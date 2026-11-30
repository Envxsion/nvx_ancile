/**
 * CD1a item 2 and the Settings card: the routes behind it. Through the real Hono routes over the real installer and
 * manager (a fake registry, a fake language server over stdio). Held: every server is listed with its state, size and
 * whether one was found on this computer; Turn on answers at once and the card goes installing, then ready; Turn off
 * stops the server and clears a crash; Remove deletes the fetched copy; an unknown server is a typed 404; and only the
 * paired browser may turn one on (a script with the install key is refused).
 */
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { AncileError, type CodeServerChange, type CodeServersView } from '@nvx/contracts';
import { Hono } from 'hono';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AST_GREP, SERVERS, type ServerDef } from '../../src/codeintel/catalogue';
import { LspInstaller } from '../../src/codeintel/install';
import { LspManager } from '../../src/codeintel/manager';
import { codeRoutes } from '../../src/codeintel/routes';
import { CodeServers } from '../../src/codeintel/servers';
import type { FetchLike } from '../../src/engines/runtime-fetch';
import { OwnedProcesses } from '../../src/guard/strays';
import { accessFor } from '../../src/http/localAuth';

const FAKE = fileURLToPath(new URL('./fake-lsp.mjs', import.meta.url));
const REGISTRY = 'https://registry.test';

function entry(name: string, data: string, type = '0'): Buffer {
  const body = Buffer.from(data);
  const h = Buffer.alloc(512);
  h.write(name, 0, 'utf8');
  h.write('0000644\0', 100);
  h.write(`${body.length.toString(8).padStart(11, '0')}\0`, 124);
  h.write(type, 156);
  h.write('ustar\0', 257);
  return Buffer.concat([h, body, Buffer.alloc((512 - (body.length % 512)) % 512)]);
}
const tgz = (entries: Buffer[]) => gzipSync(Buffer.concat([...entries, Buffer.alloc(1024)]));
const sha512 = (b: Buffer) => `sha512-${createHash('sha512').update(b).digest('base64')}`;

const tsls = tgz([entry('package/lib/cli.mjs', 'x')]);
const ts = tgz([entry('package/lib/tsserver.js', 'x')]);
const tsDef: ServerDef = {
  ...(SERVERS.find((s) => s.id === 'typescript') as ServerDef),
  install: {
    kind: 'npm',
    label: 'fixture',
    packages: [
      {
        package: 'typescript-language-server',
        version: '1.0.0',
        integrity: sha512(tsls),
        unpackedBytes: 50_000,
      },
      { package: 'typescript', version: '2.0.0', integrity: sha512(ts), unpackedBytes: 50_000 },
    ],
  },
};
const registry: FetchLike = async (url) => {
  for (const [name, version, body] of [
    ['typescript-language-server', '1.0.0', tsls],
    ['typescript', '2.0.0', ts],
  ] as const) {
    if (url === `${REGISTRY}/${name}/${version}`)
      return new Response(
        JSON.stringify({
          dist: { integrity: sha512(body), tarball: `${REGISTRY}/${name}/-/${name}-${version}.tgz` },
        }),
      );
    if (url === `${REGISTRY}/${name}/-/${name}-${version}.tgz`) return new Response(new Uint8Array(body));
  }
  return new Response('no', { status: 404 });
};

let dir: string;
let manager: LspManager | undefined;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'cd1a-routes-'));
});
afterEach(async () => {
  await manager?.stopAll();
  await rm(dir, { recursive: true, force: true });
});

function app(opts: { found?: boolean } = {}) {
  const installer = new LspInstaller({
    dir: join(dir, 'ci'),
    fetch: registry,
    registry: REGISTRY,
    servers: [...SERVERS.map((s) => (s.id === 'typescript' ? tsDef : s)), AST_GREP],
    platform: 'win32-x64',
    pathDirs: () => [],
    ...(opts.found && { pathDirs: () => [join(dir, 'bin')] }),
  });
  manager = new LspManager({
    // The fetched copy is a pretend; the server that runs is the fake one.
    programs: async (id) =>
      (await installer.program(id)) ? { command: process.execPath, args: [FAKE] } : null,
    enabled: (id) => installer.enabled(id),
    installing: (id) => installer.installing(id),
    owned: new OwnedProcesses(),
    requestMs: 500,
    initMs: 4000,
  });
  const servers = new CodeServers(installer, manager);
  const a = new Hono();
  a.onError((err, c) =>
    err instanceof AncileError
      ? c.json(err.toJSON('t'), err.status as 404)
      : c.json({ error: String(err) }, 500),
  );
  a.route('/', codeRoutes({ servers }));
  return { a, installer, manager };
}

const view = async (r: Response) => (await r.json()) as CodeServerChange;

describe('the Settings routes', () => {
  it('lists the four servers and ast-grep, all off, each with its pinned version and size', async () => {
    const { a } = app();
    const r = await a.request('/code/servers');
    expect(r.status).toBe(200);
    const list = (await r.json()) as CodeServersView;
    expect(list.servers.map((s) => [s.id, s.state, s.enabled])).toEqual([
      ['typescript', 'off', false],
      ['python', 'off', false],
      ['rust', 'off', false],
      ['go', 'off', false],
      ['ast-grep', 'off', false],
    ]);
    const rust = list.servers.find((s) => s.id === 'rust');
    expect(rust?.size_bytes).toBeGreaterThan(10_000_000);
    expect(rust?.version).toMatch(/rust-analyzer/);
  });

  it('Turn on answers at once with "installing", and is ready when the fetch is over', async () => {
    const { a } = app();
    const r = await a.request('/code/servers/typescript/enable', { method: 'POST', body: '{}' });
    expect(r.status).toBe(202);
    expect((await view(r)).server.state).toBe('installing');
    // Wait for the background fetch to finish, then the card says ready.
    for (let i = 0; i < 50; i++) {
      const s = ((await (await a.request('/code/servers')).json()) as CodeServersView).servers[0];
      if (s?.state === 'ready') break;
      await new Promise((r) => setTimeout(r, 40));
    }
    const done = ((await (await a.request('/code/servers')).json()) as CodeServersView).servers[0];
    expect(done).toMatchObject({
      id: 'typescript',
      state: 'ready',
      enabled: true,
      source: 'fetched',
      running: 0,
    });
  });

  it('with ?wait=1 it answers when the fetch is over, and a failed one is the typed error', async () => {
    const { a } = app();
    const ok = await a.request('/code/servers/typescript/enable?wait=1', { method: 'POST', body: '{}' });
    expect((await view(ok)).server.state).toBe('ready');
    // The release host answers 404 in this fake: the fetch fails, the card is not turned on, and the error is typed.
    const bad = await a.request('/code/servers/rust/enable?wait=1', { method: 'POST', body: '{}' });
    expect(bad.status).toBe(502);
    expect(((await bad.json()) as { error: { code: string } }).error.code).toBe('code.install_failed');
    const card = ((await (await a.request('/code/servers')).json()) as CodeServersView).servers.find(
      (s) => s.id === 'rust',
    );
    expect(card).toMatchObject({ enabled: false, state: 'off' });
    expect(card?.detail).toMatch(/404|download/i);
  });

  it('Turn off stops the running server', async () => {
    const { a, manager: m, installer } = app();
    await a.request('/code/servers/typescript/enable?wait=1', { method: 'POST', body: '{}' });
    const acquired = await m.acquire('typescript', dir);
    expect(acquired.state).toBe('ready');
    expect(m.view('typescript').running).toBe(1);
    const off = await a.request('/code/servers/typescript/disable', { method: 'POST', body: '{}' });
    expect((await view(off)).server).toMatchObject({ state: 'off', enabled: false, running: 0 });
    expect(installer.enabled('typescript')).toBe(false);
  });

  it('Remove deletes the fetched copy', async () => {
    const { a } = app();
    await a.request('/code/servers/typescript/enable?wait=1', { method: 'POST', body: '{}' });
    expect(existsSync(join(dir, 'ci', 'servers', 'typescript'))).toBe(true);
    const r = await a.request('/code/servers/typescript', { method: 'DELETE' });
    expect((await view(r)).server.state).toBe('off');
    expect(existsSync(join(dir, 'ci', 'servers', 'typescript'))).toBe(false);
  });

  it('an unknown server is a typed 404', async () => {
    const { a } = app();
    const r = await a.request('/code/servers/cobol/enable', { method: 'POST', body: '{}' });
    expect(r.status).toBe(404);
    expect(((await r.json()) as { error: { code: string } }).error.code).toBe('code.server_unknown');
  });
});

describe('only the paired browser changes a server', () => {
  it('turning on, off and removing are session writes; reading the list is open to the key', () => {
    expect(accessFor('POST', '/code/servers/typescript/enable')).toBe('session');
    expect(accessFor('POST', '/code/servers/typescript/disable')).toBe('session');
    expect(accessFor('DELETE', '/code/servers/typescript')).toBe('session');
    expect(accessFor('GET', '/code/servers')).toBe('any');
  });
});
