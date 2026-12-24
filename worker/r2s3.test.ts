import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { accountId, listBuckets, r2Store, signedHeaders, validBucket } from './r2s3';

// The worked examples in Amazon's "Signature Calculations for the
// Authorization Header" (Signature Version 4, S3): the same requests have to
// come out with the same signatures.
const AWS = { accessKeyId: 'AKIAIOSFODNN7EXAMPLE', secretAccessKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY', region: 'us-east-1', service: 's3' };
const AT = new Date('2013-05-24T00:00:00Z');
const HOST = 'examplebucket.s3.amazonaws.com';
const EMPTY = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';
const signature = (headers: Record<string, string>) => /Signature=([0-9a-f]+)$/.exec(headers.authorization)![1];

describe('signing requests to the S3 API', () => {
  it('signs a GET for part of an object', async () => {
    const headers = await signedHeaders({ method: 'GET', host: HOST, path: '/test.txt', headers: { range: 'bytes=0-9' }, payloadHash: EMPTY }, AWS, AT);
    expect(headers.authorization).toContain('Credential=AKIAIOSFODNN7EXAMPLE/20130524/us-east-1/s3/aws4_request, SignedHeaders=host;range;x-amz-content-sha256;x-amz-date');
    expect(signature(headers)).toBe('f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41');
    expect(headers['x-amz-date']).toBe('20130524T000000Z');
    expect(headers.host).toBeUndefined();
  });

  it('signs a PUT with its body hashed', async () => {
    const payloadHash = createHash('sha256').update('Welcome to Amazon S3.').digest('hex');
    const headers = await signedHeaders(
      { method: 'PUT', host: HOST, path: '/test%24file.text', headers: { date: 'Fri, 24 May 2013 00:00:00 GMT', 'x-amz-storage-class': 'REDUCED_REDUNDANCY' }, payloadHash },
      AWS,
      AT,
    );
    expect(signature(headers)).toBe('98ad721746da40c64f1a55b78f14c238d841ea1380cd77a1b5971af0ece108bd');
  });

  it('signs a query: a name with no value, and several sorted', async () => {
    const lifecycle = await signedHeaders({ method: 'GET', host: HOST, path: '/', query: { lifecycle: '' }, payloadHash: EMPTY }, AWS, AT);
    expect(signature(lifecycle)).toBe('fea454ca298b7da1c68078a5d1bdbfbbe0d65c699e0f91ac7a200a0136783543');
    const list = await signedHeaders({ method: 'GET', host: HOST, path: '/', query: { prefix: 'J', 'max-keys': '2' }, payloadHash: EMPTY }, AWS, AT);
    expect(signature(list)).toBe('34b48302e7b5fa45bde8084f4b7868a86f0a534bc59db6670ed5711ef69dc6f7');
  });
});

describe('what the admin types', () => {
  it('takes an account ID alone or as the S3 API address', () => {
    const id = '0123456789abcdef0123456789abcdef';
    expect(accountId(` ${id.toUpperCase()} `)).toBe(id);
    expect(accountId(`https://${id}.r2.cloudflarestorage.com`)).toBe(id);
    expect(accountId(`https://${id}.r2.cloudflarestorage.com/openfieldview`)).toBe(id);
    expect(accountId(`https://${id}.eu.r2.cloudflarestorage.com`)).toBe(id);
    expect(accountId('openfieldview')).toBeUndefined();
    expect(accountId(`https://${id}.example.com`)).toBeUndefined();
  });

  it('knows a bucket name', () => {
    expect(validBucket('openfieldview-files')).toBe(true);
    expect(validBucket('Open Field View')).toBe(false);
    expect(validBucket('-x-')).toBe(false);
  });
});

/** A stand-in for R2's S3 API that keeps objects in memory and checks each request is signed. */
function fakeR2() {
  const objects = new Map<string, Uint8Array>();
  const seen: { method: string; url: string; headers: Headers }[] = [];
  const send = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const headers = new Headers(init?.headers);
    seen.push({ method: init?.method ?? 'GET', url: String(input), headers });
    if (!headers.get('authorization')?.startsWith('AWS4-HMAC-SHA256 Credential=key-id/')) return new Response('<Error><Code>AccessDenied</Code></Error>', { status: 403 });
    const [, bucket, ...rest] = url.pathname.split('/');
    if (!bucket) return new Response('<ListAllMyBucketsResult><Buckets><Bucket><Name>photos</Name></Bucket><Bucket><Name>field-books</Name></Bucket></Buckets></ListAllMyBucketsResult>');
    if (bucket !== 'field-books') return new Response('<Error><Code>NoSuchBucket</Code></Error>', { status: 404 });
    const key = rest.map(decodeURIComponent).join('/');
    const method = init?.method ?? 'GET';
    if (!key) {
      const prefix = url.searchParams.get('prefix') ?? '';
      const max = Number(url.searchParams.get('max-keys'));
      const after = url.searchParams.get('continuation-token') ?? '';
      const keys = [...objects.keys()].filter((k) => k.startsWith(prefix) && k > after).sort();
      const page = keys.slice(0, max);
      const more = keys.length > max;
      const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
      return new Response(
        `<ListBucketResult><Name>field-books</Name><Prefix>${esc(prefix)}</Prefix><IsTruncated>${more}</IsTruncated>${page.map((k) => `<Contents><Key>${esc(k)}</Key><Size>1</Size></Contents>`).join('')}${more ? `<NextContinuationToken>${esc(page[page.length - 1])}</NextContinuationToken>` : ''}</ListBucketResult>`,
      );
    }
    if (method === 'PUT') {
      const bytes = new Uint8Array(await new Response(init!.body).arrayBuffer());
      const said = headers.get('x-amz-content-sha256');
      if (said !== 'UNSIGNED-PAYLOAD' && said !== createHash('sha256').update(bytes).digest('hex')) return new Response('<Error><Code>XAmzContentSHA256Mismatch</Code><Message>The provided hash does not match.</Message></Error>', { status: 400 });
      objects.set(key, bytes);
      return new Response('');
    }
    if (method === 'DELETE') {
      objects.delete(key);
      return new Response(null, { status: 204 });
    }
    const bytes = objects.get(key);
    if (!bytes) return new Response('<Error><Code>NoSuchKey</Code></Error>', { status: 404 });
    const range = /^bytes=(\d+)-(\d*)$/.exec(headers.get('range') ?? '');
    if (!range) return new Response(bytes, { headers: { 'content-length': String(bytes.length) } });
    const start = Number(range[1]);
    const end = Math.min(range[2] ? Number(range[2]) : bytes.length - 1, bytes.length - 1);
    if (start > end) return new Response('', { status: 416 });
    return new Response(bytes.slice(start, end + 1), { status: 206, headers: { 'content-range': `bytes ${start}-${end}/${bytes.length}` } });
  }) as typeof fetch;
  return { objects, seen, send };
}

const PLACE = { account: '0123456789abcdef0123456789abcdef', bucket: 'field-books', accessKeyId: 'key-id', secretAccessKey: 'secret' };

describe('a bucket over the S3 API', () => {
  it('writes, reads in whole and in part, lists and deletes', async () => {
    const r2 = fakeR2();
    const store = r2Store(PLACE, r2.send);
    const key = 'crew@example.com/k7m2xq-main st/2026-12-20T01-44-14Z/Job #4 & more.jxl';
    await store.put(key, 'ten bytes!', { httpMetadata: { contentType: 'text/plain' }, customMetadata: { book: 'Γέφυρα' } });
    const put = r2.seen[0];
    expect(put.url).toBe('https://0123456789abcdef0123456789abcdef.r2.cloudflarestorage.com/field-books/crew%40example.com/k7m2xq-main%20st/2026-12-20T01-44-14Z/Job%20%234%20%26%20more.jxl');
    expect(put.headers.get('x-amz-meta-book')).toBe(encodeURIComponent('Γέφυρα'));
    expect(put.headers.get('authorization')).toContain('SignedHeaders=content-type;host;x-amz-content-sha256;x-amz-date;x-amz-meta-book');

    const whole = await store.get(key);
    expect(whole!.size).toBe(10);
    expect(await whole!.text()).toBe('ten bytes!');
    const part = await store.get(key, { range: { offset: 4, length: 5 } });
    expect(part!.size).toBe(10);
    expect(await part!.text()).toBe('bytes');
    expect(await store.get(key, { range: { offset: 99, length: 5 } })).toBeNull();
    expect(await store.get('crew@example.com/nothing')).toBeNull();

    await store.put('crew@example.com/other/a.txt', new Uint8Array([1, 2, 3]));
    expect((await store.list({ prefix: 'crew@example.com/k7m2xq-main st/' })).objects).toEqual([{ key }]);
    await store.delete([key, 'crew@example.com/never-there']);
    expect([...r2.objects.keys()]).toEqual(['crew@example.com/other/a.txt']);
  });

  it('refuses bytes that are not the ones the hash names', async () => {
    const r2 = fakeR2();
    const store = r2Store(PLACE, r2.send);
    const good = createHash('sha256').update('abc').digest('hex');
    await store.put('a/b', new TextEncoder().encode('abc'), { sha256: good });
    await expect(store.put('a/c', new TextEncoder().encode('abd'), { sha256: good })).rejects.toThrow(/XAmzContentSHA256Mismatch/);
    // A stream of a known length is sent too.
    await store.put('a/d', new Response('abc').body!, { sha256: good, size: 3 });
    expect([...r2.objects.keys()].sort()).toEqual(['a/b', 'a/d']);
  });

  it('lists page by page', async () => {
    const r2 = fakeR2();
    const store = r2Store(PLACE, r2.send);
    for (let i = 0; i < 5; i++) await store.put(`u/f${i}`, 'x');
    const first = await store.list({ prefix: 'u/', limit: 2 });
    expect(first.objects.map((o) => o.key)).toEqual(['u/f0', 'u/f1']);
    expect(first.truncated).toBe(true);
    const rest = await store.list({ prefix: 'u/', limit: 1000, cursor: first.cursor });
    expect(rest.objects.map((o) => o.key)).toEqual(['u/f2', 'u/f3', 'u/f4']);
    expect(rest.truncated).toBe(false);
  });

  it('says what is wrong in words', async () => {
    const r2 = fakeR2();
    await expect(r2Store({ ...PLACE, bucket: 'no-such' }, r2.send).put('a', 'x')).rejects.toThrow(/no bucket of that name/);
    await expect(r2Store({ ...PLACE, accessKeyId: 'wrong' }, r2.send).put('a', 'x')).rejects.toThrow(/isn't allowed/);
    await expect(r2Store(PLACE, r2.send).get('a/../b')).rejects.toThrow(/can't be a file's place/);
    expect(await listBuckets(PLACE, r2.send)).toEqual(['field-books', 'photos']);
  });
});
