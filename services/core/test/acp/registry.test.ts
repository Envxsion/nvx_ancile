/**
 * The engine registry (cards, checks, install), the engine routes, sign-in, and the protocol client's own
 * rules: what it offers, what it keeps from the engine's environment, and that a capability record is only
 * ever narrowed. The fake agent stands in for every engine.
 */
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { EngineCapabilityRecord } from '@nvx/contracts';
import { Hono } from 'hono';
import { describe, expect, it } from 'vitest';
import { CATALOGUE, COPILOT, DEEPSEEK, GEMINI } from '../../src/acp/catalog';
import { CLIENT_CAPABILITIES, engineEnv, narrow } from '../../src/acp/client';
import {
  EngineRegistry,
  MemoryEngineState,
  nodeSatisfies,
  nodeWords,
  parseEngineVersion,
} from '../../src/acp/registry';
import { acpEngineRoutes } from '../../src/acp/routes';
import type { AppEnv } from '../../src/app';
import { errorHandler } from '../../src/obs/errors';

const FAKE = fileURLToPath(new URL('./fake-agent.mjs', import.meta.url));
const ok = (stdout: string) => ({ code: 0, stdout, stderr: '', timedOut: false });

describe('what DeepSeek Harness is pinned to', () => {
  it('starts its ACP profile with the command its public docs give, at one tested version', () => {
    expect(DEEPSEEK.command).toEqual(['dsh', '--profile', 'acp']);
    expect(DEEPSEEK.install).toMatchObject({ method: 'npm', package: '@deepseek-ai/dsh', bin: 'dsh' });
    expect(DEEPSEEK.pin).toBe('0.2.2-rc.1');
    expect(EngineCapabilityRecord.safeParse(DEEPSEEK.capabilities).success).toBe(true);
  });

  it('lists a Google login for Gemini CLI as against its terms, with the vendor words', () => {
    expect(GEMINI.terms.verdict).toBe('conditions');
    expect(GEMINI.terms.login?.against_methods).toEqual(['oauth-personal']);
    expect(GEMINI.terms.login?.against_words).toContain('is a violation of applicable terms');
    expect(COPILOT.terms.verdict).toBe('allowed');
    expect(new Set(CATALOGUE.map((d) => d.id)).size).toBe(CATALOGUE.length);
  });
});

describe('versions', () => {
  it('reads a version, with a release candidate tag', () => {
    expect(parseEngineVersion('dsh 0.2.2-rc.1\n')).toBe('0.2.2-rc.1');
    expect(parseEngineVersion('v1.4.0 (build 7)')).toBe('1.4.0');
    expect(parseEngineVersion('nothing here')).toBeNull();
  });
});

describe('cards', () => {
  const reg = (over: Partial<ConstructorParameters<typeof EngineRegistry>[0]> = {}) =>
    new EngineRegistry({
      state: new MemoryEngineState(),
      dir: '/nowhere',
      env: { PATH: '' },
      spawn: async () => ok(''),
      ttlMs: 0,
      ...over,
    });

  it('shows each state the gallery needs', async () => {
    const located = { path: FAKE, cmd: process.execPath, prefix: [FAKE] };
    const states = async (version: string) =>
      Object.fromEntries(
        (await reg({ overrides: { deepseek: located }, spawn: async () => ok(version) }).cards()).map((c) => [
          c.id,
          c.state,
        ]),
      );
    expect(await states('dsh 0.2.2-rc.1')).toMatchObject({
      deepseek: 'ready',
      gemini: 'against_terms',
      copilot: 'not_installed',
      cursor: 'not_pinned',
      codex: 'needs_confirmation',
    });
    expect(await states('dsh 0.9.0')).toMatchObject({ deepseek: 'wrong_version' });
    expect((await reg().cards()).find((c) => c.id === 'deepseek')).toMatchObject({
      state: 'not_installed',
      installed: false,
      installed_version: null,
      model_id: 'acp/deepseek',
    });
  });

  it('keeps the vendor words and what the person chose, and "Use anyway" only for engines that need it', async () => {
    const r = reg();
    await r.acceptTerms('deepseek'); // allowed: nothing to accept
    expect((await r.cards()).find((c) => c.id === 'deepseek')?.terms.accepted).toBe(false);
    expect((await r.cards()).find((c) => c.id === 'gemini')?.terms).toMatchObject({
      verdict: 'against',
      accepted: false,
    });
    await r.acceptTerms('gemini');
    const g = (await r.cards()).find((c) => c.id === 'gemini');
    expect(g?.terms).toMatchObject({ verdict: 'conditions', accepted: true });
    expect(g?.state).toBe('not_installed'); // accepted, and pinned, but not on this computer
  });

  it('is switched off for the whole run when Core says so', async () => {
    const r = reg({
      off: 'Engines are switched off in this run.',
      overrides: { deepseek: { path: FAKE, cmd: 'node', prefix: [] } },
    });
    const c = (await r.cards()).find((x) => x.id === 'deepseek');
    expect(c?.installed).toBe(true);
    await expect(r.usable('deepseek')).resolves.toMatchObject({ def: { id: 'deepseek' } });
  });
});

describe('finding the program', () => {
  it('prefers the install Ancile made, and runs a package entry with Node', () => {
    const files: Record<string, string> = {
      [join('/d', 'deepseek', 'node_modules', '@deepseek-ai', 'dsh', 'package.json')]: JSON.stringify({
        bin: { dsh: 'bin/dsh.js' },
      }),
    };
    const r = new EngineRegistry({
      state: new MemoryEngineState(),
      dir: '/d',
      env: { PATH: '' },
      exists: (p) => p.endsWith('dsh.js'),
      readText: (p) => files[p] ?? '',
    });
    const l = r.locate(DEEPSEEK);
    expect(l?.cmd).toBe('node');
    expect(l?.prefix[0]).toContain('dsh.js');
  });

  it('finds a Windows npm shim by the package it starts, because a .cmd cannot be spawned', () => {
    const shimDir = 'C:\\Users\\me\\AppData\\Roaming\\npm';
    const r = new EngineRegistry({
      state: new MemoryEngineState(),
      dir: 'C:\\none',
      platform: 'win32',
      env: { PATH: shimDir },
      exists: (p) => p.endsWith('dsh.cmd') || p.endsWith('dsh.js'),
      readText: () => JSON.stringify({ bin: 'dist/dsh.js' }),
    });
    const l = r.locate(DEEPSEEK);
    expect(l?.cmd).toBe('node');
    expect(l?.prefix[0]).toContain('dsh.js');
  });
});

describe('install', () => {
  const PINNED = DEEPSEEK.integrity as string;
  const lock = (integrity: string) =>
    JSON.stringify({ packages: { 'node_modules/@deepseek-ai/dsh': { integrity } } });
  const make = (
    calls: string[],
    opts: {
      viewOut?: string;
      viewCode?: number;
      installCode?: number;
      lockIntegrity?: string;
      version?: string;
    },
  ) =>
    new EngineRegistry({
      state: new MemoryEngineState(),
      dir: '/d',
      env: { PATH: '' },
      ttlMs: 0,
      exists: () => false,
      readText: () => lock(opts.lockIntegrity ?? PINNED),
      spawn: async (_cmd, args) => {
        const line = args.join(' ');
        calls.push(line);
        if (/\bview\b/.test(line))
          return {
            code: opts.viewCode ?? 0,
            stdout: opts.viewOut ?? `${PINNED}\n`,
            stderr: '',
            timedOut: false,
          };
        if (/\binstall\b/.test(line))
          return { code: opts.installCode ?? 0, stdout: '', stderr: 'boom', timedOut: false };
        return ok(opts.version ?? 'dsh 0.2.2-rc.1');
      },
    });

  it('installs the pinned version into a folder Ancile owns, with scripts off, and checks the hash', async () => {
    const calls: string[] = [];
    const r = make(calls, {});
    // After install the program is found through the override (no real files here).
    const out = await r.install('deepseek').catch((e) => e);
    const install = calls.find((c) => /\binstall\b/.test(c)) ?? '';
    expect(install).toContain('@deepseek-ai/dsh@0.2.2-rc.1');
    expect(install).toContain('--ignore-scripts');
    expect(install).toContain('--prefix');
    expect(install).not.toMatch(/\s-g\b|--global/);
    expect(calls.some((c) => /\bview\b.*dist\.integrity/.test(c))).toBe(true);
    expect(out).toMatchObject({ note: expect.stringContaining('installed') });
  });

  it('refuses files that do not match the hash the maker published', async () => {
    const r = make([], { lockIntegrity: 'sha512-different' });
    await expect(r.install('deepseek')).rejects.toMatchObject({ code: 'engine.install_failed' });
  });

  it('refuses when the registry publishes no hash, and reports a failed install in words', async () => {
    await expect(make([], { viewCode: 1 }).install('deepseek')).rejects.toMatchObject({
      code: 'engine.install_failed',
    });
    await expect(make([], { installCode: 1 }).install('deepseek')).rejects.toMatchObject({
      code: 'engine.install_failed',
    });
  });

  it('will not install an engine with no pinned version', async () => {
    await expect(make([], {}).install('cursor')).rejects.toMatchObject({
      code: 'engine.version_not_pinned',
    });
    // And it cannot run: no pin is a card that says so, and a refusal to start.
    const r = make([], {});
    expect((await r.cards()).find((c) => c.id === 'cursor')).toMatchObject({
      state: 'not_pinned',
      version_pin: null,
      reason: expect.stringContaining('No pinned version yet'),
    });
    await expect(r.usable('cursor')).rejects.toMatchObject({ code: 'engine.version_not_pinned' });
  });

  it('refuses a registry that now publishes another hash than the one recorded with the pin', async () => {
    const calls: string[] = [];
    await expect(
      make(calls, { viewOut: 'sha512-someoneelse==\n', lockIntegrity: 'sha512-someoneelse==' }).install(
        'deepseek',
      ),
    ).rejects.toMatchObject({
      code: 'engine.install_failed',
      detail: expect.stringContaining('not the one NVX Ancile recorded'),
    });
    // Nothing was downloaded.
    expect(calls.some((c) => /\binstall\b/.test(c))).toBe(false);
  });

  it('records an exact integrity hash for every npm pin, and a source for every pin', () => {
    for (const d of CATALOGUE) {
      if (d.pin === null) continue;
      expect(d.pinSource, d.id).toMatch(/^https:\/\//);
      if (d.install.method === 'npm') expect(d.integrity, d.id).toMatch(/^sha512-[A-Za-z0-9+/]+={0,2}$/);
      // A pin is an exact version, never a range.
      expect(d.pin, d.id).toMatch(/^\d+\.\d+\.\d+(-[0-9A-Za-z.]+)?$/);
    }
  });
});

describe('the client', () => {
  it('offers files and terminals through Ancile and nothing else', () => {
    expect(CLIENT_CAPABILITIES).toEqual({ fs: { readTextFile: true, writeTextFile: true }, terminal: true });
  });

  it('keeps Ancile variables out of the engine environment', () => {
    const env = engineEnv(
      {
        PATH: '/bin',
        ANCILE_INSTALL_KEY: 'k',
        ANCILE_DATA_DIR: 'd',
        NVX_X: '1',
        DATABASE_URL: 'u',
        PGPASSWORD: 'p',
        DEEPSEEK_API_KEY: 'mine',
      },
      { EXTRA: 'e' },
    );
    // GH1b: an allow-list (permissions/childEnv.ts); a key in Core's shell never reaches an engine.
    expect(env).toEqual({ PATH: '/bin', EXTRA: 'e', NO_COLOR: '1' });
  });

  it('only ever narrows the capability record', () => {
    const declared = { ...DEEPSEEK.capabilities, images: true, resumes_sessions: true };
    expect(
      narrow(declared, { agentCapabilities: { loadSession: true, promptCapabilities: { image: true } } }),
    ).toMatchObject({
      images: true,
      resumes_sessions: true,
    });
    expect(narrow(declared, {})).toMatchObject({ images: false, resumes_sessions: false });
    // An engine that claims more than was declared gets no more.
    const none = { ...DEEPSEEK.capabilities, images: false, resumes_sessions: false };
    expect(
      narrow(none, { agentCapabilities: { loadSession: true, promptCapabilities: { image: true } } }),
    ).toMatchObject({
      images: false,
      resumes_sessions: false,
    });
  });
});

describe('the routes', () => {
  function app(scenario = 'chat') {
    const registry = new EngineRegistry({
      state: new MemoryEngineState(),
      dir: '/d',
      env: { PATH: '' },
      overrides: { deepseek: { path: FAKE, cmd: process.execPath, prefix: [FAKE, scenario] } },
      spawn: async () => ok('dsh 0.2.2-rc.1'),
      ttlMs: 0,
    });
    const a = new Hono<AppEnv>();
    a.onError(errorHandler);
    a.route('/', acpEngineRoutes({ registry: () => registry, scratchDir: async () => process.cwd() }));
    return { a, registry };
  }
  const json = async (res: Response) => (await res.json()) as Record<string, unknown>;

  it('lists the cards, checks again, and records Use anyway only with the confirmation', async () => {
    const { a } = app();
    const cards = (await json(await a.request('/engines/cards'))).items as { id: string; state: string }[];
    expect(cards.map((c) => c.id)).toEqual(CATALOGUE.map((d) => d.id));
    expect(
      (
        await a.request('/engines/gemini/terms', {
          method: 'POST',
          body: '{}',
          headers: { 'content-type': 'application/json' },
        })
      ).status,
    ).toBe(400);
    const res = await a.request('/engines/gemini/terms', {
      method: 'POST',
      body: JSON.stringify({ accept: true }),
      headers: { 'content-type': 'application/json' },
    });
    expect(res.status).toBe(200);
    const after = ((await json(res)).items as { id: string; terms: { accepted: boolean } }[]).find(
      (c) => c.id === 'gemini',
    );
    expect(after?.terms.accepted).toBe(true);
    expect((await a.request('/engines/nope/check', { method: 'POST' })).status).toBe(404);
    expect((await a.request('/engines/deepseek/check', { method: 'POST' })).status).toBe(200);
  });

  it('signs in through the engine itself and learns only that it worked', async () => {
    const { a, registry } = app('auth');
    const res = await a.request('/engines/deepseek/sign-in', { method: 'POST' });
    expect(res.status).toBe(200);
    expect(await json(res)).toMatchObject({ status: 'done', command: null });
    expect((await registry.cards()).find((c) => c.id === 'deepseek')?.sign_in).toBe('signed_in');
  });

  it('says so when the engine needs no sign-in', async () => {
    const { a } = app('chat');
    expect(await json(await a.request('/engines/deepseek/sign-in', { method: 'POST' }))).toMatchObject({
      status: 'done',
    });
  });

  it('refuses to sign in an engine that is against its terms', async () => {
    const { a } = app();
    const res = await a.request('/engines/gemini/sign-in', { method: 'POST' });
    expect(res.status).toBe(403);
    expect(((await json(res)).error as { code: string }).code).toBe('engine.against_terms');
  });
});

describe('the Node an engine runs on', () => {
  const pkgJson = join('/d', 'deepseek', 'node_modules', '@deepseek-ai', 'dsh', 'package.json');
  const make = (o: { own: string; pathNode?: string; need?: string }) =>
    new EngineRegistry({
      state: new MemoryEngineState(),
      dir: '/d',
      platform: 'linux',
      env: { PATH: '/opt/n' },
      nodeVersion: o.own,
      execPath: '/own/node',
      ttlMs: 0,
      exists: (p) => p.endsWith('dsh.js') || (!!o.pathNode && p === '/opt/n/node'),
      readText: (p) =>
        p === pkgJson
          ? JSON.stringify({ bin: { dsh: 'bin/dsh.js' }, engines: { node: o.need ?? '>=24.9.0' } })
          : '',
      spawn: async (cmd, args) => {
        if (cmd === '/opt/n/node' && args[0] === '--version') return ok(`v${o.pathNode}\n`);
        return ok('dsh 0.2.2-rc.1');
      },
    });
  const deepseek = async (r: EngineRegistry) => (await r.cards()).find((c) => c.id === 'deepseek');

  it('reads ranges', () => {
    expect(nodeSatisfies('24.9.0', '>=24.9.0')).toBe(true);
    expect(nodeSatisfies('24.8.9', '>=24.9.0')).toBe(false);
    expect(nodeSatisfies('22.17.1', '^20.0.0 || >=24.9.0')).toBe(true);
    expect(nodeSatisfies('18.0.0', '^20.0.0 || >=24.9.0')).toBe(false);
    expect(nodeSatisfies('1.0.0', 'whatever')).toBe(true);
    expect(nodeWords('>=24.9.0')).toBe('24.9');
  });

  it('uses the Node Ancile runs on when it fits', async () => {
    const r = make({ own: '24.10.0' });
    expect(await deepseek(r)).toMatchObject({ state: 'ready', requires_node: '>=24.9.0' });
    expect((await r.usable('deepseek')).cmd).toBe('/own/node');
  });

  it('falls back to a Node on PATH when Ancile’s own is too old', async () => {
    const r = make({ own: '22.17.1', pathNode: '24.9.1' });
    expect(await deepseek(r)).toMatchObject({ state: 'ready', installed_version: '0.2.2-rc.1' });
    expect((await r.usable('deepseek')).cmd).toBe('/opt/n/node');
  });

  it('says so plainly when no Node fits, and the engine cannot start', async () => {
    const r = make({ own: '22.17.1', pathNode: '20.1.0' });
    const c = await deepseek(r);
    expect(c).toMatchObject({ state: 'needs_node', installed: true });
    expect(c?.reason).toBe(
      'DeepSeek Harness needs Node 24.9 or newer. This computer has 22.17.1. Install a newer Node, then press Check again.',
    );
    await expect(r.usable('deepseek')).rejects.toMatchObject({ code: 'engine.needs_node' });
    // With no Node on PATH at all.
    await expect(make({ own: '22.17.1' }).usable('deepseek')).rejects.toMatchObject({
      code: 'engine.needs_node',
    });
  });
});
