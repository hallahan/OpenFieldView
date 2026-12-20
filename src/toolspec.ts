// How a tool for an AI assistant is described, and the check of what an
// assistant sends it. The map page's tools (agenttools.ts) and the connector
// for chat apps (worker/mcp.ts) are both written this way.
//
// Nothing is imported here: the app and the Worker both use it.

import { ToolError } from './pointtable';

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json | undefined };
export type JsonSchema = { [key: string]: Json | undefined };

export interface ToolSpec {
  name: string;
  /** A few words, for a list of tools. */
  title: string;
  /** What it does and when to use it, written for the assistant. */
  description: string;
  inputSchema: JsonSchema;
  /** It only reads: nothing changes. */
  readOnly: boolean;
}

/**
 * What an assistant sent a tool, checked against the tool's schema as far as
 * the tools use one: unknown names, missing values, and plain types. Throws
 * words the assistant can act on.
 */
export function checkInput(spec: ToolSpec, input: unknown): Record<string, unknown> {
  const args = input === undefined || input === null ? {} : input;
  if (typeof args !== 'object' || Array.isArray(args)) throw new ToolError(`${spec.name} takes an object of named values, such as ${example(spec)}.`);
  const schema = spec.inputSchema as { properties: Record<string, JsonSchema>; required?: string[] };
  const given = args as Record<string, unknown>;
  for (const key of Object.keys(given)) {
    if (!Object.hasOwn(schema.properties, key)) throw new ToolError(`${spec.name} has no "${key}". It takes: ${Object.keys(schema.properties).join(', ') || 'nothing'}.`);
  }
  for (const key of schema.required ?? []) {
    if (given[key] === undefined || given[key] === null) throw new ToolError(`${spec.name} needs "${key}": ${String(schema.properties[key].description ?? '')}`);
  }
  for (const [key, value] of Object.entries(given)) {
    if (value === undefined || value === null) continue;
    const s = schema.properties[key];
    const type = s.type as string;
    const ok =
      type === 'string'
        ? typeof value === 'string'
        : type === 'number'
          ? typeof value === 'number' && Number.isFinite(value)
          : type === 'integer'
            ? typeof value === 'number' && Number.isInteger(value)
            : type === 'boolean'
              ? typeof value === 'boolean'
              : type === 'array'
                ? Array.isArray(value) && value.every((v) => typeof v === ((s.items as JsonSchema).type as string))
                : typeof value === 'object' && !Array.isArray(value);
    if (!ok) throw new ToolError(`"${key}" of ${spec.name} should be ${type === 'array' ? `a list of ${(s.items as JsonSchema).type as string}s` : `${/^[aeiou]/.test(type) ? 'an' : 'a'} ${type}`}.`);
    const choices = s.enum as string[] | undefined;
    if (choices && !choices.includes(value as string)) throw new ToolError(`"${key}" of ${spec.name} is one of: ${choices.join(', ')}.`);
  }
  return given;
}

function example(spec: ToolSpec): string {
  const required = (spec.inputSchema.required as string[] | undefined) ?? [];
  return `{${required.map((k) => `${k}: …`).join(', ')}}`;
}
