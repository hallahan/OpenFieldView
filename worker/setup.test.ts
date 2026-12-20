// A freshly deployed site where ADMIN_EMAIL and ADMIN_PASSWORD never reached
// the Worker: nobody can become the admin, and sign-in has to say why.

import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { unstable_startWorker } from 'wrangler';

const ORIGIN = 'http://example.com';
let worker: Awaited<ReturnType<typeof unstable_startWorker>>;

beforeAll(async () => {
  worker = await unstable_startWorker({
    config: resolve(__dirname, 'wrangler.setup.test.jsonc'),
    dev: { persist: mkdtempSync(join(tmpdir(), 'openfieldview-setup-test-')), server: { port: 0 }, inspector: false, logLevel: 'none', watch: false },
  });
}, 60_000);

afterAll(async () => {
  await worker?.dispose();
});

async function post(path: string, body: unknown) {
  const res = await worker.fetch(`${ORIGIN}/api${path}`, {
    method: 'POST',
    headers: { origin: ORIGIN, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  return { status: res.status, data: (await res.json()) as { error?: string } };
}

describe('a site without its admin secrets', () => {
  it('names the missing secrets when a sign-in fails', async () => {
    const tried = await post('/signin', { email: 'admin@example.com', password: 'admin-setup-1' });
    expect(tried.status).toBe(401);
    expect(tried.data.error).toMatch(/don't match an account/);
    expect(tried.data.error).toMatch(/ADMIN_EMAIL or ADMIN_PASSWORD/);
  });

  it('says so instead when the site is a preview', async () => {
    const preview = await unstable_startWorker({
      config: resolve(__dirname, 'wrangler.setup.test.jsonc'),
      bindings: { PREVIEW: { type: 'plain_text', value: '1' } },
      dev: { persist: mkdtempSync(join(tmpdir(), 'openfieldview-preview-test-')), server: { port: 0 }, inspector: false, logLevel: 'none', watch: false },
    });
    try {
      const res = await preview.fetch(`${ORIGIN}/api/signin`, {
        method: 'POST',
        headers: { origin: ORIGIN, 'content-type': 'application/json' },
        body: JSON.stringify({ email: 'admin@example.com', password: 'admin-setup-1' }),
      });
      expect(res.status).toBe(401);
      const { error } = (await res.json()) as { error: string };
      expect(error).toMatch(/This is a preview/);
      expect(error).not.toMatch(/ADMIN_/);
    } finally {
      await preview.dispose();
    }
  }, 60_000);

  it('still lets people sign up and sign in', async () => {
    expect((await post('/signup', { email: 'crew@example.com', password: 'surveying1' })).status).toBe(200);
    expect((await post('/signin', { email: 'crew@example.com', password: 'surveying1' })).status).toBe(200);
  });
});
