import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { NAME, fill, findOrCreateBucket, findOrCreateDatabase, shortReason, withStorage, withoutStorage } from './preview-storage.mjs';

const ID = '3f1c2d4e-0000-4000-8000-123456789abc';

/** An account as wrangler would show it, and the commands run against it. */
function account(databases: string[], buckets: string[]) {
  const ran: string[] = [];
  const run = (...args: string[]) => {
    const command = args.slice(0, 3).join(' ');
    ran.push(command);
    if (command.startsWith('d1 list')) return JSON.stringify(databases.map((name) => ({ name, uuid: name === NAME ? ID : 'other' })));
    if (command.startsWith('d1 create')) return void databases.push(args[2]), '';
    if (command === 'r2 bucket info') {
      if (!buckets.includes(args[3])) throw new Error('The specified bucket does not exist.');
      return '{}';
    }
    if (command === 'r2 bucket create') return void buckets.push(args[3]), '';
    throw new Error(`unexpected: ${command}`);
  };
  return { ran, run };
}

describe('storage for previews', () => {
  it('fills the empty previews block of the real wrangler.jsonc', () => {
    const config = readFileSync(resolve(__dirname, '../wrangler.jsonc'), 'utf8');
    const filled = fill(config, withStorage(ID))!;
    expect(filled).toContain(`"database_name": "${NAME}", "database_id": "${ID}"`);
    expect(filled).toContain(`"bucket_name": "${NAME}"`);
    expect(filled).toContain('"vars": { "PREVIEW": "1" }');
    // The live site's own database and bucket are untouched.
    expect(filled).toContain('"d1_databases": [{ "binding": "DB", "database_name": "openfieldview" }]');
    expect(filled).toContain('"r2_buckets": [{ "binding": "BUCKET", "bucket_name": "openfieldview" }]');
  });

  it('leaves a previews block someone has already written', () => {
    expect(fill('{ "previews": { "vars": {} } }', withStorage(ID))).toBeNull();
  });

  it('creates the database and the bucket the first time', () => {
    const { ran, run } = account(['openfieldview'], ['openfieldview']);
    expect(findOrCreateDatabase(run)).toBe(ID);
    findOrCreateBucket(run);
    expect(ran).toEqual(['d1 list --json', `d1 create ${NAME}`, 'd1 list --json', 'r2 bucket info', 'r2 bucket create']);
  });

  it('only looks them up after that', () => {
    const { ran, run } = account(['openfieldview', NAME], ['openfieldview', NAME]);
    expect(findOrCreateDatabase(run)).toBe(ID);
    findOrCreateBucket(run);
    expect(ran).toEqual(['d1 list --json', 'r2 bucket info']);
  });

  it('keeps a short reason, without ids, when it fails', () => {
    const printed = `\n\u001b[31m✘ \u001b[41;31m[\u001b[41;97mERROR\u001b[41;31m]\u001b[0m A request to the Cloudflare API (/accounts/0123456789abcdef0123456789abcdef/d1/database) failed.\n\n  Authentication error [code: 10000]\n\n`;
    const why = shortReason(printed);
    expect(why).toBe('A request to the Cloudflare API (/accounts/…/d1/database) failed. Authentication error [code: 10000]');
    expect(JSON.parse(`{${withoutStorage(why)}}`).previews.vars).toEqual({ PREVIEW: '1', PREVIEW_STORAGE_ERROR: why });
  });
});
