import { describe, expect, it } from 'vitest';
import worker from './index';

// A pull request's preview is deployed with no database or bucket unless
// wrangler.jsonc gives previews their own ("previews").
describe('a copy of the site with no database', () => {
  it('says accounts are off instead of failing', async () => {
    const res = await worker.fetch(new Request('https://preview.example/api/session'), {});
    expect(res.status).toBe(503);
    const body = (await res.json()) as { error: string; noStorage: boolean };
    expect(body.noStorage).toBe(true);
    expect(body.error).toMatch(/no database/);
  });

  it('passes on why the preview has no storage', async () => {
    const env = { PREVIEW_STORAGE_ERROR: 'Authentication error [code: 10000]' };
    const res = await worker.fetch(new Request('https://preview.example/api/session'), env);
    expect(((await res.json()) as { error: string }).error).toMatch(/storage failed: Authentication error \[code: 10000\]/);
  });
});
