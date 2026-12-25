/** Whether the bytes are packed with gzip, whatever the file is called. */
export const isGzip = (b: Uint8Array): boolean => b[0] === 0x1f && b[1] === 0x8b;

/** Unpack gzip with the browser's own decompressor. */
export async function gunzip(bytes: Uint8Array): Promise<Uint8Array> {
  const stream = new Response(bytes as BodyInit).body!.pipeThrough(new DecompressionStream('gzip'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** The first of what packed bytes hold. They may stop short, as the start of a file does. */
export async function peek(bytes: Uint8Array): Promise<Uint8Array> {
  const reader = new Response(bytes as BodyInit).body!.pipeThrough(new DecompressionStream('gzip')).getReader();
  const first = await reader.read().catch(() => undefined);
  reader.cancel().catch(() => undefined);
  return first?.value ?? new Uint8Array();
}
