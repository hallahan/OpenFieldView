// AI layers kept in memory, for the connector's tests: what worker/ailayers.ts
// does with the database and the bucket, without either.

import type { AiLayer } from '../../src/aigeo';
import { ToolError } from '../../src/pointtable';
import type { AiStore } from '../aitools';

export const TEST_KEY = 'ofv_k3x9wq_test-key';

export function memoryAiStore(origin: string, images: Record<string, Uint8Array> = {}): AiStore & { rows: AiLayer[]; kept: Map<string, Uint8Array> } {
  const rows: AiLayer[] = [];
  const kept = new Map<string, Uint8Array>();
  let n = 0;
  return {
    rows,
    kept,
    async layers() {
      return rows;
    },
    async writer(_book, key) {
      if (!key) throw new ToolError("Adding to a field book needs its AI key.");
      if (key !== TEST_KEY) throw new ToolError("That AI key isn't right.");
      return { keyId: 1, label: 'Test assistant', day: '2026-03-15' };
    },
    async save(_book, writer, s) {
      const old = s.id ? rows.find((r) => r.id === s.id) : undefined;
      const id = old?.id ?? `layer${++n}`;
      const keep = s.upload === false && !s.data && old;
      const layer: AiLayer = {
        id,
        name: s.name,
        kind: s.kind,
        notes: s.notes,
        madeBy: s.madeBy,
        day: writer.day,
        createdAt: old?.createdAt ?? '2026-03-15T20:00:00.000Z',
        updatedAt: '2026-03-15T21:00:00.000Z',
        size: s.data?.length ?? (keep ? old.size : 0),
        ready: !!s.data || (keep ? old.ready : false),
        meta: s.meta,
      };
      if (s.data) kept.set(id, s.data);
      if (old) rows[rows.indexOf(old)] = layer;
      else rows.push(layer);
      return { layer, ...(!s.data && !keep ? { uploadUrl: `${origin}/api/ai-uploads/token-${id}`, uploadUntil: '2026-03-15T22:00:00.000Z' } : {}) };
    },
    async data(_book, layer) {
      return kept.get(layer.id);
    },
    async remove(_book, _writer, id) {
      const at = rows.findIndex((r) => r.id === id);
      if (at >= 0) rows.splice(at, 1);
      kept.delete(id);
    },
    async fetchImage(url) {
      const bytes = images[url];
      if (!bytes) throw new ToolError(`Fetching ${url} answered 404.`);
      return bytes;
    },
  };
}
