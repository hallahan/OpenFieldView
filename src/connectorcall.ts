// OpenFieldView's connector (worker/mcp.ts), called from the map page: the
// server an AI app talks to at /mcp, on this same site. It keeps no session,
// so one request is a whole call.
//
// An assistant at work in the browser (the Claude desktop app's browser,
// Claude in Chrome) gets every connector tool this way through
// `openfieldview.connector` (src/agent.ts), the ones that add to a field book
// with its AI key included, without a connector added to its app.

import { ToolError } from './pointtable';
import type { Json } from './toolspec';

type Fetcher = (url: string, init: RequestInit) => Promise<Response>;

/** The older protocol's version: it needs no handshake first, and the connector answers a call on its own. */
const VERSION = '2025-06-18';

async function rpc(method: string, params: Record<string, unknown>, fetcher: Fetcher): Promise<Record<string, unknown>> {
  let res: Response;
  try {
    res = await fetcher('/mcp', {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json', 'mcp-protocol-version': VERSION },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    });
  } catch {
    throw new ToolError("The connector couldn't be reached: the page may be offline. Try again in a moment.");
  }
  const body = (await res.json().catch(() => ({}))) as { result?: Record<string, unknown>; error?: { message?: string } };
  if (body.error || !body.result) throw new ToolError(body.error?.message ?? `The connector answered ${res.status}.`);
  return body.result;
}

/** Run one of the connector's tools. Resolves with what it answers; rejects with the connector's own words on what to change. */
export async function callConnector(name: string, input: Record<string, Json>, fetcher: Fetcher = (u, i) => fetch(u, i)): Promise<Json> {
  const got = (await rpc('tools/call', { name, arguments: input }, fetcher)) as { content?: { text?: string }[]; structuredContent?: Json; isError?: boolean };
  const text = got.content?.[0]?.text ?? '';
  if (got.isError) throw new ToolError(text || 'The connector refused that.');
  if (got.structuredContent !== undefined) return got.structuredContent;
  try {
    return JSON.parse(text) as Json;
  } catch {
    return text;
  }
}

/** The connector's tools, with what each takes. The map window's own tool is for the window, not for an assistant. */
export async function connectorTools(fetcher: Fetcher = (u, i) => fetch(u, i)): Promise<Json> {
  const got = (await rpc('tools/list', {}, fetcher)) as { tools?: { name: string; title?: string; description?: string; inputSchema?: Json }[] };
  return (got.tools ?? []).filter((t) => t.name !== 'map_data').map((t) => ({ name: t.name, title: t.title ?? t.name, description: t.description ?? '', inputSchema: t.inputSchema ?? {} }));
}
