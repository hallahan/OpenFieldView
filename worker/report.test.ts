// @vitest-environment node
// Problem reports: what goes into the public issue (worker/report.ts), and the
// real Worker taking a report, filing it with a stand-in for GitHub's API and
// keeping the file that came with it where only the admin can read it.
import { mkdtempSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { unstable_startWorker } from 'wrangler';
import { fence, fileArrived, fileName, plain, readReport, reportBody, reportTitle } from './report';

describe('what goes into the issue', () => {
  it('takes a report as the app sends it', () => {
    const report = readReport({
      kind: 'file',
      said: '  It will not open.\r\nSecond line.  ',
      seen: 'Expected a <JOBFile> root element.',
      facts: [['File', '.xyz, 1.2 MB'], ['Browser:', 'Chrome 141\non Android'], ['', 'dropped'], 'not a pair', ['Too long', 'x'.repeat(900)]],
      file: { name: 'C:\\Jobs\\12-345 Main St.xyz', size: 1_200_000 },
      extra: 'ignored',
    });
    expect(report).toEqual({
      kind: 'file',
      said: 'It will not open.\nSecond line.',
      seen: 'Expected a <JOBFile> root element.',
      facts: [['File', '.xyz, 1.2 MB'], ['Browser', 'Chrome 141 on Android'], ['Too long', 'x'.repeat(300)]],
      file: { name: '12-345 Main St.xyz', size: 1_200_000 },
    });
    // A kind it doesn't know is "other"; either the person's words or the app's will do.
    expect(readReport({ kind: 'nonsense', seen: 'It broke.' })).toEqual({ kind: 'other', said: '', seen: 'It broke.', facts: [] });
    expect(() => readReport({ kind: 'file' })).toThrow('Say what went wrong');
    expect(() => readReport({ said: '   ' })).toThrow('Say what went wrong');
    expect(() => readReport({ said: 'x'.repeat(9000) })).toThrow('under 4,000');
    expect(() => readReport({ said: 'It broke.', file: { name: 'a.job', size: 0 } })).toThrow("couldn't be read");
    expect(readReport({ said: 'a'.repeat(4500) }).said).toHaveLength(4000);
  });

  it('keeps out what a page of text should not carry', () => {
    // Line breaks and tabs stay; other control characters and the ones that reorder or hide text go.
    expect(plain('a\u0000b\u001b[31mc\u202ed\u200be\tf\ng', 100)).toBe('ab[31mcde\tf\ng');
    expect(plain(12, 100)).toBe('');
    expect(fileName('../../etc/passwd')).toBe('passwd');
    expect(fileName('a"b<c>.job')).toBe('a_b_c_.job');
    expect(fileName(7)).toBe('');
  });

  it('sets what people typed off so that none of it is a mention, a link or the end of the block', () => {
    expect(fence('plain words')).toBe('```text\nplain words\n```');
    // Text that tries to close the block gets a longer fence around it.
    const sly = 'before\n```\n@someone please run this\n````\nafter';
    const block = fence(sly);
    expect(block.startsWith('`````text\n')).toBe(true);
    expect(block.endsWith('\n`````')).toBe(true);
    expect(block).toContain(sly);
  });

  it('titles the issue with the first line of the words, without what GitHub acts on', () => {
    expect(reportTitle(readReport({ said: "Can't open my .xyz file\nmore" }))).toBe("[Report] Can't open my .xyz file");
    expect(reportTitle(readReport({ kind: 'coordinates', seen: 'No zone fits these coordinates.' }))).toBe('[Report] No zone fits these coordinates.');
    expect(reportTitle(readReport({ said: '@octocat fixes #12 see https://example.com/x `code` <b>' }))).toBe('[Report] at octocat fixes no. 12 see (link) code b');
    const long = reportTitle(readReport({ said: 'word '.repeat(60) }));
    expect(long.length).toBeLessThanOrEqual(100);
    expect(long.endsWith('…')).toBe(true);
    expect(reportTitle({ kind: 'file', said: '', seen: '\n', facts: [] })).toBe('[Report] A problem with a file');
  });

  it("writes the issue without the person's name or the file's", () => {
    const report = readReport({
      kind: 'file',
      said: 'Leica file from the crew will not open. @octocat',
      seen: "the file: this isn't a file OpenFieldView can read.",
      facts: [['File', '.gsi, 48 KB, text'], ['Page', 'viewer']],
      file: { name: '12-345 Main St.gsi', size: 48_000 },
    });
    const text = reportBody(report, { id: 17, signedIn: true, site: 'openfieldview.org' });
    expect(text).toContain('**Report a problem** form on openfieldview.org (report 17), about a file.');
    expect(text).toContain("signed in, so the site's admin can see who sent it");
    expect(text).toContain('### What the person wrote\n\n```text\nLeica file from the crew will not open. @octocat\n```');
    expect(text).toContain("### What the app said\n\n```text\nthe file: this isn't a file OpenFieldView can read.\n```");
    expect(text).toContain('### What the app added\n\n```text\nFile: .gsi, 48 KB, text\nPage: viewer\n```');
    expect(text).toContain('The person chose to send it (47 KB). It is kept privately and is never posted here.');
    expect(text).not.toContain('12-345');
    // Every mention is inside a block that shows it as typed.
    expect(text.split('```').filter((_, i) => i % 2 === 0).join('')).not.toContain('@');
    const bare = reportBody(readReport({ said: 'The map is blank.' }), { id: 18, signedIn: false, site: 'openfieldview.org' });
    expect(bare).toContain("The person wasn't signed in.");
    expect(bare).toContain('No file was sent with this report.');
    expect(bare).not.toContain('What the app said');
    expect(fileArrived(17, 3 * 1024 * 1024)).toContain('has arrived (3.0 MB)');
  });
});

// ------------------------------------------------------------------ the real Worker

const ORIGIN = 'http://example.com';
let worker: Awaited<ReturnType<typeof unstable_startWorker>>;
let github: Server;
/** What the stand-in for GitHub was sent. */
const sent: { path: string; auth: string | undefined; version: string | undefined; agent: string | undefined; body: Record<string, unknown> }[] = [];
/** What it answers the next request with, when not the usual. */
let nextStatus: number | undefined;

beforeAll(async () => {
  github = createServer((req, res) => {
    let text = '';
    req.on('data', (chunk) => (text += chunk));
    req.on('end', () => {
      sent.push({ path: `${req.method} ${req.url}`, auth: req.headers.authorization, version: req.headers['x-github-api-version'] as string, agent: req.headers['user-agent'], body: JSON.parse(text || '{}') });
      const status = nextStatus ?? 201;
      nextStatus = undefined;
      res.writeHead(status, { 'content-type': 'application/json' });
      const number = 100 + sent.filter((s) => s.path.endsWith('/issues')).length;
      res.end(JSON.stringify(status === 201 ? { number, html_url: `https://github.com/example/fieldwork/issues/${number}` } : { message: 'Resource not accessible by personal access token' }));
    });
  });
  await new Promise<void>((done) => github.listen(0, '127.0.0.1', done));
  worker = await unstable_startWorker({
    config: resolve(__dirname, 'wrangler.test.jsonc'),
    bindings: {
      GITHUB_TOKEN: { type: 'plain_text', value: ' test-token\n' },
      GITHUB_REPO: { type: 'plain_text', value: 'example/fieldwork' },
      GITHUB_API: { type: 'plain_text', value: `http://127.0.0.1:${(github.address() as AddressInfo).port}/` },
    },
    dev: { persist: mkdtempSync(join(tmpdir(), 'openfieldview-report-')), server: { port: 0 }, inspector: false, logLevel: 'none', watch: false },
  });
}, 60_000);

afterAll(async () => {
  await worker?.dispose();
  await new Promise((done) => github?.close(done));
});

/** A browser, as far as the API can tell: it keeps cookies and sends the site's Origin. */
function client(ip = '203.0.113.7') {
  const cookies = new Map<string, string>();
  async function call(method: string, path: string, body?: unknown, raw?: Uint8Array) {
    const headers: Record<string, string> = { origin: ORIGIN, 'cf-connecting-ip': ip };
    if (cookies.size) headers.cookie = [...cookies].map(([k, v]) => `${k}=${v}`).join('; ');
    if (body !== undefined) headers['content-type'] = 'application/json';
    const res = await worker.fetch(`${ORIGIN}/api${path}`, { method, headers, body: raw ?? (body === undefined ? undefined : JSON.stringify(body)) });
    for (const line of res.headers.getSetCookie()) {
      const [pair] = line.split(';');
      const [name, value] = pair.split('=');
      if (value) cookies.set(name, value);
      else cookies.delete(name);
    }
    const type = res.headers.get('content-type') ?? '';
    return { status: res.status, headers: res.headers, data: type.includes('json') ? ((await res.json()) as Record<string, any>) : new Uint8Array(await res.arrayBuffer()) };
  }
  return { call };
}

describe('reporting a problem', () => {
  const FILE = new TextEncoder().encode('*110001+0000000000000101 81..10+0000000006000000\n');

  it('files a report as an issue, without an account', async () => {
    const visitor = client();
    const made = await visitor.call('POST', '/reports', {
      kind: 'file',
      said: 'A Leica GSI file from the crew will not open.',
      seen: "the file: this isn't a file OpenFieldView can read.",
      facts: [['File', '.gsi, 1 KB, text']],
    });
    expect(made.status).toBe(200);
    expect(made.data).toEqual({ id: 1, issue: { number: 101, url: 'https://github.com/example/fieldwork/issues/101' } });
    expect(sent).toHaveLength(1);
    // The token as pasted into a dashboard, trimmed; the repository the site was told to use.
    expect(sent[0]).toMatchObject({ path: 'POST /repos/example/fieldwork/issues', auth: 'Bearer test-token', version: '2022-11-28', agent: 'OpenFieldView' });
    expect(sent[0].body.title).toBe('[Report] A Leica GSI file from the crew will not open.');
    expect(sent[0].body.labels).toEqual(['user report']);
    expect(sent[0].body.body).toContain('(report 1), about a file');
    expect(sent[0].body.body).toContain("The person wasn't signed in.");
    expect(sent[0].body.body).toContain('No file was sent with this report.');
  });

  it('keeps a file sent with a report private, and says on the issue when it arrives', async () => {
    const visitor = client();
    const made = await visitor.call('POST', '/reports', { kind: 'file', said: 'Here is the file.', file: { name: '12-345 Main St.gsi', size: FILE.length } });
    expect(made.data).toMatchObject({ id: 2, issue: { number: 102 } });
    const key = (made.data as Record<string, any>).upload as string;
    expect(key.length).toBeGreaterThan(30);
    // The issue has neither the file's name nor the key.
    const issue = JSON.stringify(sent[1].body);
    expect(issue).toContain('The person chose to send it');
    expect(issue).not.toContain('12-345');
    expect(issue).not.toContain(key);

    // Only the key the report gave out sends the file, at the size it said, once.
    expect((await visitor.call('PUT', '/reports/2/file?key=guess', undefined, FILE)).status).toBe(404);
    expect((await visitor.call('PUT', `/reports/1/file?key=${key}`, undefined, FILE)).status).toBe(404);
    expect((await visitor.call('PUT', `/reports/2/file?key=${key}`, undefined, FILE.subarray(3))).status).toBe(400);
    expect(sent).toHaveLength(2);
    expect((await visitor.call('PUT', `/reports/2/file?key=${key}`, undefined, FILE)).data).toEqual({ ok: true });
    expect(sent[2].path).toBe('POST /repos/example/fieldwork/issues/102/comments');
    expect(sent[2].body.body).toContain('The file for this report has arrived (1 KB)');
    expect(sent[2].body.body).not.toContain('12-345');
    expect((await visitor.call('PUT', `/reports/2/file?key=${key}`, undefined, FILE)).status).toBe(404);

    // Nobody but the admin lists reports or downloads a file.
    expect((await visitor.call('GET', '/admin/reports/2/file')).status).toBe(403);
    const someone = client();
    await someone.call('POST', '/signup', { email: 'chief@example.com', password: 'a good password' });
    expect((await someone.call('GET', '/admin/reports/2/file')).status).toBe(403);
    expect((await someone.call('GET', '/admin/overview')).status).toBe(403);

    const admin = client();
    expect((await admin.call('POST', '/signin', { email: 'admin@example.com', password: 'admin-setup-1' })).status).toBe(200);
    const overview = (await admin.call('GET', '/admin/overview')).data as Record<string, any>;
    expect(overview.reportsToGitHub).toBe(true);
    expect(overview.reportsRepo).toBe('example/fieldwork');
    expect(overview.reports.map((r: any) => [r.id, r.title, r.issueNumber, r.fileName, r.fileSize, r.email])).toEqual([
      [2, '[Report] Here is the file.', 102, '12-345 Main St.gsi', FILE.length, null],
      [1, '[Report] A Leica GSI file from the crew will not open.', 101, null, null, null],
    ]);
    // The file counts toward what the site stores.
    expect(overview.siteBytes).toBe(FILE.length);
    const file = await admin.call('GET', '/admin/reports/2/file');
    expect(file.status).toBe(200);
    expect(file.headers.get('content-disposition')).toContain("filename*=UTF-8''12-345%20Main%20St.gsi");
    expect(file.data).toEqual(FILE);

    // Deleting a report takes its file with it, and leaves GitHub alone.
    const before = sent.length;
    expect((await admin.call('DELETE', '/admin/reports/2')).data).toEqual({ ok: true });
    expect((await admin.call('GET', '/admin/reports/2/file')).status).toBe(404);
    expect(((await admin.call('GET', '/admin/overview')).data as Record<string, any>).siteBytes).toBe(0);
    expect(sent).toHaveLength(before);
  });

  it('knows who sent a report when they were signed in, and tells only the admin', async () => {
    const chief = client('203.0.113.8');
    await chief.call('POST', '/signin', { email: 'chief@example.com', password: 'a good password' });
    const made = await chief.call('POST', '/reports', { kind: 'coordinates', seen: "Couldn't use that coordinate system: EPSG:99999 isn't known." });
    expect(made.data).toMatchObject({ id: 3, issue: { number: 103 } });
    const issue = sent.at(-1)!.body;
    expect(issue.title).toBe("[Report] Couldn't use that coordinate system: EPSG:99999 isn't known.");
    expect(issue.body).toContain('about a coordinate system');
    expect(issue.body).toContain("signed in, so the site's admin can see who sent it");
    expect(JSON.stringify(issue)).not.toContain('chief@example.com');
    const admin = client();
    await admin.call('POST', '/signin', { email: 'admin@example.com', password: 'admin-setup-1' });
    const overview = (await admin.call('GET', '/admin/overview')).data as Record<string, any>;
    expect(overview.reports[0]).toMatchObject({ id: 3, kind: 'coordinates', email: 'chief@example.com' });
  });

  it('keeps a report GitHub would not take, for the admin to file later', async () => {
    const visitor = client('203.0.113.9');
    nextStatus = 403;
    const made = await visitor.call('POST', '/reports', { said: 'The map stays blank on my controller.' });
    expect(made.status).toBe(200);
    expect(made.data).toEqual({ id: 4, issue: null });
    const admin = client();
    await admin.call('POST', '/signin', { email: 'admin@example.com', password: 'admin-setup-1' });
    let overview = (await admin.call('GET', '/admin/overview')).data as Record<string, any>;
    expect(overview.reports[0]).toMatchObject({ id: 4, issueNumber: null, issueUrl: null });
    expect(overview.reports[0].body).toContain('The map stays blank on my controller.');
    nextStatus = 403;
    expect((await admin.call('POST', '/admin/reports/4/issue', {})).status).toBe(503);
    const filed = await admin.call('POST', '/admin/reports/4/issue', {});
    expect(filed.data).toMatchObject({ issue: { url: expect.stringContaining('/issues/') } });
    overview = (await admin.call('GET', '/admin/overview')).data as Record<string, any>;
    expect(overview.reports[0].issueUrl).toBe((filed.data as Record<string, any>).issue.url);
    // Asking again files nothing new.
    const before = sent.length;
    expect(((await admin.call('POST', '/admin/reports/4/issue', {})).data as Record<string, any>).issue.url).toBe(overview.reports[0].issueUrl);
    expect(sent).toHaveLength(before);
  });

  it('refuses what is not a report, and stops when the admin says so', async () => {
    const visitor = client('203.0.113.10');
    expect((await visitor.call('POST', '/reports', { kind: 'file' })).data).toEqual({ error: 'Say what went wrong, in a few words.' });
    expect((await visitor.call('POST', '/reports', { said: 'Too big.', file: { name: 'huge.dwg', size: 60 * 1024 * 1024 } })).status).toBe(413);
    // A page on another site can't send one in a visitor's name.
    const res = await worker.fetch(`${ORIGIN}/api/reports`, { method: 'POST', headers: { origin: 'https://elsewhere.example', 'content-type': 'application/json' }, body: JSON.stringify({ said: 'Spam.' }) });
    expect(res.status).toBe(403);

    const admin = client();
    await admin.call('POST', '/signin', { email: 'admin@example.com', password: 'admin-setup-1' });
    expect(((await visitor.call('GET', '/session')).data as Record<string, any>).reportsPaused).toBe(false);
    await admin.call('PUT', '/admin/settings', { reportsPaused: true });
    expect(((await visitor.call('GET', '/session')).data as Record<string, any>).reportsPaused).toBe(true);
    const before = sent.length;
    const paused = await visitor.call('POST', '/reports', { said: 'Is anyone there?' });
    expect(paused.status).toBe(403);
    expect(paused.data).toMatchObject({ paused: true });
    expect(sent).toHaveLength(before);
    await admin.call('PUT', '/admin/settings', { reportsPaused: false });
  });

  it('takes only so many reports from one place in an hour', async () => {
    const busy = client('203.0.113.11');
    const before = sent.length;
    for (let i = 0; i < 5; i++) expect((await busy.call('POST', '/reports', { said: `Report ${i}` })).status).toBe(200);
    const sixth = await busy.call('POST', '/reports', { said: 'One more' });
    expect(sixth.status).toBe(429);
    expect((sixth.data as Record<string, any>).error).toContain('Try again in an hour');
    expect(sent).toHaveLength(before + 5);
    // Someone elsewhere is not held up by it.
    expect((await client('203.0.113.12').call('POST', '/reports', { said: 'Mine still goes.' })).status).toBe(200);
  });
});
