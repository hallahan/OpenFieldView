// A Cloudflare R2 bucket reached over R2's S3 API, for a copy of OpenFieldView
// that runs on its own server instead of on Cloudflare (docs/own-server.md).
// A Worker on Cloudflare is given its bucket by wrangler.jsonc and never comes
// here. Requests are signed with AWS Signature Version 4, using Web Crypto.

import type { PutOptions, Store, StoredObject } from './storage';

export interface R2Account {
  /** The Cloudflare account's id: the start of the bucket's S3 API address. */
  account: string;
  accessKeyId: string;
  secretAccessKey: string;
}

export interface R2Place extends R2Account {
  bucket: string;
}

const enc = new TextEncoder();
const hex = (bytes: ArrayBuffer) => [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, '0')).join('');

/** The hash of nothing: what a request without a body is signed with. */
const EMPTY_HASH = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';
/** Signed without its body's hash. R2 takes that over HTTPS. */
const UNSIGNED = 'UNSIGNED-PAYLOAD';

async function hmac(key: ArrayBuffer | Uint8Array, message: string): Promise<ArrayBuffer> {
  const k = await crypto.subtle.importKey('raw', key, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return crypto.subtle.sign('HMAC', k, enc.encode(message));
}

/** Percent-encode as Signature Version 4 wants: everything but letters, digits and - . _ ~ */
export const uriEncode = (s: string) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

/** A query as it is signed, and so as it has to be sent: sorted, and encoded the same way. */
const queryString = (query: Record<string, string> = {}) =>
  Object.entries(query)
    .map(([k, v]) => `${uriEncode(k)}=${uriEncode(v)}`)
    .sort()
    .join('&');

/** "/bucket/a%20folder/file.jxl" for a bucket and a key. */
const objectPath = (bucket: string, key: string) => `/${[bucket, ...key.split('/')].map(uriEncode).join('/')}`;

export interface Signing {
  accessKeyId: string;
  secretAccessKey: string;
  region: string;
  service: string;
}

/**
 * The headers to send with a request so that it is signed: the ones given,
 * all of which are signed, with x-amz-date and Authorization added. `path` is
 * already percent-encoded. `query` is not.
 */
export async function signedHeaders(
  request: { method: string; host: string; path: string; query?: Record<string, string>; headers?: Record<string, string>; payloadHash: string },
  signing: Signing,
  at = new Date(),
): Promise<Record<string, string>> {
  const amzDate = at.toISOString().replace(/[-:]|\.\d{3}/g, '');
  const day = amzDate.slice(0, 8);
  const headers: Record<string, string> = { host: request.host, 'x-amz-content-sha256': request.payloadHash, 'x-amz-date': amzDate };
  for (const [name, value] of Object.entries(request.headers ?? {})) headers[name.toLowerCase()] = value.trim().replace(/\s+/g, ' ');
  const names = Object.keys(headers).sort();
  const query = queryString(request.query);
  const canonical = [request.method, request.path, query, ...names.map((n) => `${n}:${headers[n]}`), '', names.join(';'), request.payloadHash].join('\n');
  const scope = `${day}/${signing.region}/${signing.service}/aws4_request`;
  const toSign = ['AWS4-HMAC-SHA256', amzDate, scope, hex(await crypto.subtle.digest('SHA-256', enc.encode(canonical)))].join('\n');
  let key: ArrayBuffer | Uint8Array = enc.encode(`AWS4${signing.secretAccessKey}`);
  for (const part of [day, signing.region, signing.service, 'aws4_request']) key = await hmac(key, part);
  const signature = hex(await hmac(key, toSign));
  const { host: _host, ...sent } = headers;
  return { ...sent, authorization: `AWS4-HMAC-SHA256 Credential=${signing.accessKeyId}/${scope}, SignedHeaders=${names.join(';')}, Signature=${signature}` };
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const unescapeXml = (s: string) =>
  s.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (_, e: string) =>
    e[0] === '#' ? String.fromCodePoint(e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : Number(e.slice(1))) : ENTITIES[e.toLowerCase()],
  );
/** The text of every <tag> in a piece of XML, in order. */
const tagsOf = (xml: string, tag: string) => [...xml.matchAll(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`, 'g'))].map((m) => unescapeXml(m[1]));

/** What R2 said was wrong, out of its XML answer. */
async function problem(res: Response): Promise<string> {
  let text = '';
  try {
    text = await res.text();
  } catch {
    // The status has to do.
  }
  const code = tagsOf(text, 'Code')[0];
  const message = tagsOf(text, 'Message')[0];
  if (code === 'InvalidAccessKeyId' || code === 'SignatureDoesNotMatch' || res.status === 401) return "R2 didn't accept the access key ID and secret access key. Check both.";
  if (code === 'AccessDenied' || res.status === 403) return "That R2 token isn't allowed to do this. It needs Object Read & Write on the bucket.";
  if (code === 'NoSuchBucket') return "The account has no bucket of that name.";
  return `R2 answered ${res.status}${code ? ` (${code})` : ''}${message ? `: ${message}` : ''}.`;
}

/** Header values travel as plain ASCII. Anything else (a book named in Greek) is percent-encoded. */
// eslint-disable-next-line no-control-regex
const headerSafe = (v: string) => (/^[\x20-\x7e]*$/.test(v) ? v : encodeURIComponent(v));

/** An account id as typed, or pasted as the bucket's S3 API address. Undefined when it is neither. */
export function accountId(typed: string): string | undefined {
  const t = typed.trim().toLowerCase();
  const m = /^(?:https?:\/\/)?([0-9a-f]{32})(?:\.(?:eu\.|fedramp\.)?r2\.cloudflarestorage\.com(?:\/.*)?)?$/.exec(t);
  return m?.[1];
}

/** What R2 allows a bucket to be called. */
export const validBucket = (name: string) => /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(name);

/** Calls to one account's S3 API. `send` is fetch, except in the tests. */
function client(account: R2Account, send: typeof fetch) {
  const host = `${account.account}.r2.cloudflarestorage.com`;
  const signing: Signing = { accessKeyId: account.accessKeyId, secretAccessKey: account.secretAccessKey, region: 'auto', service: 's3' };
  return async (method: string, path: string, options: { query?: Record<string, string>; headers?: Record<string, string>; unsigned?: Record<string, string>; body?: BodyInit; payloadHash?: string } = {}) => {
    const headers = await signedHeaders({ method, host, path, query: options.query, headers: options.headers, payloadHash: options.payloadHash ?? (options.body === undefined ? EMPTY_HASH : UNSIGNED) }, signing);
    const search = queryString(options.query);
    let res: Response;
    try {
      res = await send(`https://${host}${path}${search ? `?${search}` : ''}`, { method, headers: { ...headers, ...options.unsigned }, body: options.body });
    } catch (e) {
      throw new Error(`Couldn't reach Cloudflare R2 (${(e as Error).message}). Check the account ID and this server's connection.`);
    }
    return res;
  };
}

/** The buckets a token can see. Only a token for the whole account can list them. */
export async function listBuckets(account: R2Account, send: typeof fetch = fetch): Promise<string[]> {
  const res = await client(account, send)('GET', '/');
  if (!res.ok) throw new Error(await problem(res));
  return tagsOf(await res.text(), 'Name').sort();
}

declare const FixedLengthStream: undefined | (new (length: number) => { readable: ReadableStream; writable: WritableStream });

export function r2Store(place: R2Place, send: typeof fetch = fetch): Store {
  const call = client(place, send);
  const at = (key: string) => {
    // A URL drops "." and ".." folders, so the address would not be the one that was signed.
    if (!key || key.split('/').some((part) => !part || part === '.' || part === '..')) throw new Error(`"${key}" can't be a file's place in a bucket.`);
    return objectPath(place.bucket, key);
  };
  return {
    async get(key, options): Promise<StoredObject | null> {
      const range = options?.range;
      const unsigned = range ? { range: `bytes=${range.offset}-${range.length === undefined ? '' : range.offset + range.length - 1}` } : undefined;
      const res = await call('GET', at(key), { unsigned });
      // 416: the part asked for starts past the end of the file.
      if (res.status === 404 || res.status === 416) {
        await res.body?.cancel();
        return null;
      }
      if (!res.ok) throw new Error(await problem(res));
      const whole = /\/(\d+)$/.exec(res.headers.get('content-range') ?? '')?.[1];
      return { size: Number(whole ?? res.headers.get('content-length') ?? 0), body: res.body ?? new Response('').body!, text: () => res.text(), arrayBuffer: () => res.arrayBuffer() };
    },

    async put(key, value, options: PutOptions = {}) {
      const headers: Record<string, string> = {};
      if (options.httpMetadata?.contentType) headers['content-type'] = options.httpMetadata.contentType;
      for (const [name, v] of Object.entries(options.customMetadata ?? {})) headers[`x-amz-meta-${name.toLowerCase()}`] = headerSafe(v);
      let body: BodyInit;
      if (value instanceof ReadableStream) {
        // R2 wants to know the length before the first byte. A stream of a known length is sent as it comes; any other is read first.
        if (options.size !== undefined && typeof FixedLengthStream === 'function') {
          const fixed = new FixedLengthStream(options.size);
          // A stream that ends early or fails makes the request fail, which is reported below.
          void value.pipeTo(fixed.writable).catch(() => {});
          body = fixed.readable;
        } else body = await new Response(value).arrayBuffer();
      } else body = value as BodyInit;
      // Sent with its hash, R2 refuses bytes that don't match it.
      const res = await call('PUT', at(key), { headers, body, payloadHash: options.sha256?.toLowerCase() });
      if (!res.ok) throw new Error(await problem(res));
      await res.body?.cancel();
    },

    async delete(keys) {
      const all = typeof keys === 'string' ? [keys] : keys;
      // A few at a time. Deleting what isn't there is not an error.
      for (let i = 0; i < all.length; i += 8) {
        await Promise.all(
          all.slice(i, i + 8).map(async (key) => {
            const res = await call('DELETE', at(key), { payloadHash: EMPTY_HASH });
            if (!res.ok && res.status !== 404) throw new Error(await problem(res));
            await res.body?.cancel();
          }),
        );
      }
    },

    async list(options) {
      const query: Record<string, string> = { 'list-type': '2', 'max-keys': String(Math.min(options.limit ?? 1000, 1000)) };
      if (options.prefix) query.prefix = options.prefix;
      if (options.cursor) query['continuation-token'] = options.cursor;
      const res = await call('GET', `/${uriEncode(place.bucket)}`, { query });
      if (!res.ok) throw new Error(await problem(res));
      const xml = await res.text();
      const cursor = tagsOf(xml, 'NextContinuationToken')[0];
      const truncated = tagsOf(xml, 'IsTruncated')[0] === 'true' && !!cursor;
      // A key sits inside <Contents>; the <Prefix> the answer repeats is not one.
      const objects = [...xml.matchAll(/<Contents>([\s\S]*?)<\/Contents>/g)].flatMap((m) => tagsOf(m[1], 'Key')).map((key) => ({ key }));
      return truncated ? { objects, truncated: true, cursor } : { objects, truncated: false };
    },
  };
}
