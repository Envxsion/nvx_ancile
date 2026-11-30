/**
 * GH1d: "Use my stored key for this tool". Through the real entry points: the registry (usable, cards), the routes,
 * the real spawn path (a real child process, and a real turn against the fake agent). Made-up keys only; nothing is
 * installed, signed in or spent.
 *
 * What it proves: off by default (nothing chosen, nothing passes, even with a key in Core's own shell); once chosen, the
 * chosen engine's own process gets exactly that one variable under the name its catalogue entry declares; no other
 * engine, no terminal and no tool command gets it; the card, the cards list, an error and the logs never carry the value.
 */
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { CredentialId, EngineCard } from '@nvx/contracts';
import { Hono } from 'hono';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CATALOGUE, CODEX, DEEPSEEK, GEMINI } from '../../src/acp/catalog';
import { engineEnv, spawnEngine } from '../../src/acp/client';
import { type EngineKeySource, engineKeySource, keyEnvFor } from '../../src/acp/engine-key';
import { AcpLive } from '../../src/acp/live';
import { EngineRegistry, MemoryEngineState } from '../../src/acp/registry';
import { acpEngineRoutes } from '../../src/acp/routes';
import type { AppEnv } from '../../src/app';
import { accessFor } from '../../src/http/localAuth';
import { errorHandler } from '../../src/obs/errors';
import { BuiltinPolicy } from '../../src/permissions/cedar';
import { createGate } from '../../src/permissions/gate';
import { MemoryPermissionStore } from '../../src/permissions/store';
import type { RunContext } from '../../src/runs/engine';
import { MemoryRunEventLog } from '../../src/runs/events';
import { MemoryRunStore } from '../../src/runs/store';
import { MemorySecretStore, SecretBox } from '../../src/secrets';
import { MemoryThreadRepo } from '../../src/threads/repo';

const FAKE = fileURLToPath(new URL('./fake-agent.mjs', import.meta.url));
const WS = 'wsp_01TESTWORKSPACE000000000000';

// Made up for this test. None is a real key.
const GOOGLE = 'AIza-made-up-google-key-for-the-test';
const OPENAI = 'sk-made-up-openai-key-for-the-test';
const SHELL_GEMINI = 'shell-gemini-made-up';
const SHELL_ANTHROPIC = 'shell-anthropic-made-up';

const NAMES: Record<string, string> = {
  google: 'Google',
  openai: 'OpenAI',
  github: 'GitHub',
  deepseek: 'DeepSeek',
};

function keySource(saved: Record<string, string>): EngineKeySource {
  return {
    async saved() {
      return Object.keys(saved).map((id) => ({ id: id as CredentialId, name: NAMES[id] ?? id }));
    },
    nameOf: (id) => NAMES[id] ?? id,
    async value(id) {
      return saved[id];
    },
  };
}

const ok = (stdout: string) => ({ code: 0, stdout, stderr: '', timedOut: false });
const post = (a: Hono<AppEnv>, path: string, body: unknown) =>
  a.request(path, {
    method: 'POST',
    body: JSON.stringify(body),
    headers: { 'content-type': 'application/json' },
  });

/**
 * A registry over the real catalogue, with every engine "installed" at its pin through a stand-in program: each one's
 * program carries its id, and the version probe answers that engine's own pin.
 */
function readyRegistry(keys: EngineKeySource | undefined, env: Record<string, string> = { PATH: '' }) {
  const overrides = Object.fromEntries(
    CATALOGUE.map((d) => [d.id, { path: FAKE, cmd: process.execPath, prefix: [FAKE, 'chat', d.id] }]),
  );
  return new EngineRegistry({
    state: new MemoryEngineState(),
    dir: '/d',
    env,
    overrides,
    spawn: async (_cmd, args) => ok(CATALOGUE.find((d) => args.includes(d.id))?.pin ?? '0.0.0'),
    ttlMs: 0,
    ...(keys && { keys }),
  });
}

/** What a real child process sees, as names that look like keys, and the value of one named variable. */
async function whatTheChildSees(env: Record<string, string>, of: string) {
  const script =
    'const k=Object.keys(process.env).filter(n=>/KEY|TOKEN|SECRET|PASSWORD/i.test(n)).sort();' +
    `process.stdout.write(JSON.stringify({names:k,value:process.env[${JSON.stringify(of)}]??null}))`;
  const proc = spawnEngine({ cmd: process.execPath, args: ['-e', script], env });
  let out = '';
  proc.child.stdout?.setEncoding('utf8');
  proc.child.stdout?.on('data', (d: string) => {
    out += d;
  });
  await new Promise<void>((resolve) => proc.child.on('exit', () => resolve()));
  return JSON.parse(out) as { names: string[]; value: string | null };
}

const SHELL_KEYS = {
  GEMINI_API_KEY: SHELL_GEMINI,
  ANTHROPIC_API_KEY: SHELL_ANTHROPIC,
  OPENAI_API_KEY: 'shell-openai-made-up',
  DEEPSEEK_API_KEY: 'shell-deepseek-made-up',
  COPILOT_GITHUB_TOKEN: 'shell-copilot-made-up',
};
let savedShell: Record<string, string | undefined>;

beforeEach(() => {
  savedShell = Object.fromEntries(Object.keys(SHELL_KEYS).map((k) => [k, process.env[k]]));
  Object.assign(process.env, SHELL_KEYS);
});
afterEach(() => {
  for (const [k, v] of Object.entries(savedShell)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
});

describe('the catalogue declares which engines take a stored key, and under which name', () => {
  it('names one variable and the saved keys that fit, for the engines whose makers document one', () => {
    const decl = Object.fromEntries(CATALOGUE.filter((d) => d.stored_key).map((d) => [d.id, d.stored_key]));
    expect(decl).toMatchObject({
      gemini: { env: 'GEMINI_API_KEY', from: ['google'] },
      codex: { env: 'OPENAI_API_KEY', from: ['openai'] },
      copilot: { env: 'COPILOT_GITHUB_TOKEN', from: ['github'] },
      deepseek: { env: 'DEEPSEEK_API_KEY', from: ['deepseek'] },
    });
    // An engine with no declaration takes no key from NVX Ancile.
    expect(CATALOGUE.find((d) => d.id === 'cursor')?.stored_key ?? null).toBeNull();
  });
});

describe('off by default', () => {
  it('hands an engine nothing when nothing is chosen, even with its key set in Core’s own shell', async () => {
    const reg = readyRegistry(keySource({ google: GOOGLE, openai: OPENAI }));
    const u = await reg.usable('deepseek');
    expect(u.keyEnv).toEqual({});
    const seen = await whatTheChildSees({ ...u.env, ...u.keyEnv }, 'DEEPSEEK_API_KEY');
    expect(seen.names).toEqual([]);
    expect(seen.value).toBeNull();
  });

  it('still hands nothing when the registry has no key source at all', async () => {
    const reg = readyRegistry(undefined);
    expect(await reg.keyEnv('deepseek')).toEqual({});
    await expect(reg.setStoredKey('deepseek', 'deepseek')).rejects.toMatchObject({
      code: 'engine.key_not_saved',
    });
  });
});

describe('once chosen: exactly one variable, to that engine only', () => {
  it('gives the chosen engine’s own process exactly that one name, and no other key-like name', async () => {
    const reg = readyRegistry(keySource({ google: GOOGLE, openai: OPENAI }));
    await reg.setStoredKey('gemini', 'google');
    // Gemini CLI needs its key to count as the allowed login, so it starts with it.
    const u = await reg.usable('gemini');
    expect(u.keyEnv).toEqual({ GEMINI_API_KEY: GOOGLE });
    expect(u.login?.method).toBe('gemini-api-key');
    const seen = await whatTheChildSees({ ...u.env, ...u.keyEnv }, 'GEMINI_API_KEY');
    expect(seen.names).toEqual(['GEMINI_API_KEY']);
    expect(seen.value).toBe(GOOGLE);
  });

  it('gives no other engine that key, and no engine a key it did not choose', async () => {
    const reg = readyRegistry(keySource({ google: GOOGLE, openai: OPENAI }));
    await reg.setStoredKey('gemini', 'google');
    // Codex and DeepSeek have chosen nothing: they get nothing, and the Google key is nowhere in their start.
    for (const id of ['codex', 'deepseek', 'copilot', 'cursor', 'goose']) {
      expect(await reg.keyEnv(id), id).toEqual({});
    }
    // Codex's own choice is the OpenAI key under OpenAI's name; Gemini's key never reaches it.
    await reg.setStoredKey('codex', 'openai');
    expect(await reg.keyEnv('codex')).toEqual({ OPENAI_API_KEY: OPENAI });
    expect(JSON.stringify(await reg.keyEnv('codex'))).not.toContain(GOOGLE);
    expect(await reg.keyEnv('gemini')).toEqual({ GEMINI_API_KEY: GOOGLE });
  });

  it('keeps the key out of the terminal tab and the engine’s tool commands', async () => {
    const reg = readyRegistry(keySource({ google: GOOGLE }));
    await reg.setStoredKey('gemini', 'google');
    const u = await reg.usable('gemini');
    // `env` (the catalogue's) is what a sign-in terminal tab and a tool command start from: no key in it.
    expect(JSON.stringify(u.env)).not.toContain(GOOGLE);
    expect(Object.keys(u.env)).not.toContain('GEMINI_API_KEY');
    // The terminal's own environment function, with the engine's `env` alone, holds no key-like name.
    expect(Object.keys(engineEnv(process.env, u.env)).filter((n) => /KEY|TOKEN/i.test(n))).toEqual([]);
  });

  it('turning it off hands nothing again', async () => {
    const reg = readyRegistry(keySource({ google: GOOGLE }));
    await reg.setStoredKey('gemini', 'google');
    expect(await reg.keyEnv('gemini')).toEqual({ GEMINI_API_KEY: GOOGLE });
    await reg.setStoredKey('gemini', null);
    expect(await reg.keyEnv('gemini')).toEqual({});
  });

  it('hands nothing when the chosen key is no longer saved, and the card says so', async () => {
    const saved: Record<string, string> = { google: GOOGLE };
    const reg = readyRegistry(keySource(saved));
    await reg.setStoredKey('gemini', 'google');
    delete saved.google;
    expect(await reg.keyEnv('gemini')).toEqual({});
    const card = (await reg.cards(true)).find((c) => c.id === 'gemini') as EngineCard;
    expect(card.stored_key).toMatchObject({
      chosen: { id: 'google', name: 'Google' },
      missing: true,
      choices: [],
    });
  });

  it('only a key its catalogue entry says fits, and only one that is saved', async () => {
    const reg = readyRegistry(keySource({ google: GOOGLE, openai: OPENAI }));
    await expect(reg.setStoredKey('gemini', 'openai')).rejects.toMatchObject({
      code: 'engine.key_wrong_kind',
    });
    await expect(reg.setStoredKey('cursor', 'openai')).rejects.toMatchObject({
      code: 'engine.key_unsupported',
    });
    await expect(reg.setStoredKey('deepseek', 'deepseek')).rejects.toMatchObject({
      code: 'engine.key_not_saved',
    });
    // A choice the catalogue no longer allows (a changed entry) hands nothing, whatever was stored.
    expect(
      await keyEnvFor(
        { stored_key: { env: 'X', from: ['google'] } },
        'openai',
        keySource({ openai: OPENAI }),
      ),
    ).toEqual({});
  });
});

describe('Gemini CLI: a key in Core’s shell no longer counts, a stored one does', () => {
  it('stays against its maker’s terms until a stored key is chosen, whatever the shell holds', async () => {
    const reg = readyRegistry(keySource({ google: GOOGLE }), { PATH: '', GEMINI_API_KEY: SHELL_GEMINI });
    const before = (await reg.cards(true)).find((c) => c.id === 'gemini') as EngineCard;
    expect(before.state).toBe('against_terms');
    expect(before.reason).toContain('Choose a stored key on this card');
    await expect(reg.usable('gemini')).rejects.toMatchObject({ code: 'engine.against_terms' });
    await reg.setStoredKey('gemini', 'google');
    const after = (await reg.cards(true)).find((c) => c.id === 'gemini') as EngineCard;
    expect(after.state).not.toBe('against_terms');
    expect(after.stored_key).toMatchObject({
      env: 'GEMINI_API_KEY',
      chosen: { id: 'google', name: 'Google' },
      missing: false,
    });
  });
});

describe('the routes', () => {
  function app(keys = keySource({ google: GOOGLE, openai: OPENAI })) {
    const registry = readyRegistry(keys);
    const a = new Hono<AppEnv>();
    a.onError(errorHandler);
    a.route('/', acpEngineRoutes({ registry: () => registry, scratchDir: async () => process.cwd() }));
    return { a, registry };
  }
  const cardsOf = async (res: Response) => ((await res.json()) as { items: EngineCard[] }).items;

  it('lists the choices by name, and a choice by name, and never a value', async () => {
    const { a } = app();
    const before = await cardsOf(await a.request('/engines/cards'));
    const g = before.find((c) => c.id === 'gemini') as EngineCard;
    expect(g.stored_key).toEqual({
      env: 'GEMINI_API_KEY',
      chosen: null,
      missing: false,
      choices: [{ id: 'google', name: 'Google' }],
    });
    expect(before.find((c) => c.id === 'cursor')?.stored_key ?? null).toBeNull();

    const res = await post(a, '/engines/gemini/key', { key: 'google' });
    expect(res.status).toBe(200);
    const text = await res.text();
    const after = (JSON.parse(text) as { items: EngineCard[] }).items.find(
      (c) => c.id === 'gemini',
    ) as EngineCard;
    expect(after.stored_key?.chosen).toEqual({ id: 'google', name: 'Google' });
    // Not in this answer, and not in the next one.
    for (const t of [text, await (await a.request('/engines/cards')).text()]) {
      expect(t).not.toContain(GOOGLE);
      expect(t).not.toContain(OPENAI);
    }
    const off = await post(a, '/engines/gemini/key', { key: null });
    expect((await cardsOf(off)).find((c) => c.id === 'gemini')?.stored_key?.chosen).toBeNull();
  });

  it('refuses plainly, with codes that are documented, and never repeats a value', async () => {
    const { a } = app();
    const cases: [string, unknown, number, string][] = [
      ['/engines/cursor/key', { key: 'openai' }, 400, 'engine.key_unsupported'],
      ['/engines/gemini/key', { key: 'openai' }, 400, 'engine.key_wrong_kind'],
      ['/engines/deepseek/key', { key: 'deepseek' }, 409, 'engine.key_not_saved'],
      ['/engines/nothing/key', { key: 'google' }, 404, 'engine.unknown'],
    ];
    for (const [path, body, status, code] of cases) {
      const res = await post(a, path, body);
      const text = await res.text();
      expect(res.status, path).toBe(status);
      expect(text, path).toContain(code);
      expect(text, path).not.toContain(GOOGLE);
      expect(text, path).not.toContain(OPENAI);
    }
    // A value is not a key id: the body takes a credential id only, and nothing else.
    expect((await post(a, '/engines/gemini/key', { key: GOOGLE })).status).toBe(400);
    expect((await post(a, '/engines/gemini/key', { key: 'google', value: GOOGLE })).status).toBe(400);
  });
});

describe('who may choose, and what is written down', () => {
  it('is the paired browser’s alone: a script holding the install key cannot point an engine at a saved key', () => {
    expect(accessFor('POST', '/api/v1/engines/gemini/key')).toBe('session');
    expect(accessFor('POST', '/engines/codex/key')).toBe('session');
    // The cards stay readable the way they were.
    expect(accessFor('GET', '/api/v1/engines/cards')).toBe('any');
  });

  it('writes no value to a log: choosing, starting, and turning off say only the key’s id', async () => {
    const lines: string[] = [];
    const out = process.stdout.write.bind(process.stdout);
    const err = process.stderr.write.bind(process.stderr);
    const grab = (chunk: unknown) => {
      lines.push(String(chunk));
      return true;
    };
    process.stdout.write = grab as typeof process.stdout.write;
    process.stderr.write = grab as typeof process.stderr.write;
    try {
      const reg = readyRegistry(keySource({ google: GOOGLE, openai: OPENAI }));
      await reg.setStoredKey('gemini', 'google');
      await reg.usable('gemini');
      await reg.cards(true, { usage: true });
      await reg.setStoredKey('gemini', null);
      await expect(reg.setStoredKey('gemini', 'openai')).rejects.toBeDefined();
    } finally {
      process.stdout.write = out;
      process.stderr.write = err;
    }
    const all = lines.join('');
    expect(all).toContain('the person chose a stored key for an engine');
    expect(all).not.toContain(GOOGLE);
    expect(all).not.toContain(OPENAI);
  });
});

describe('the saved keys, as the secret store holds them', () => {
  it('lists the keys that are saved by name and reads one only when asked', async () => {
    const store = new MemorySecretStore(new SecretBox(randomBytes(32).toString('base64')));
    await store.seed('OPENAI_API_KEY', OPENAI);
    const src = engineKeySource(store);
    expect(await src.saved()).toEqual([{ id: 'openai', name: 'OpenAI' }]);
    expect(await src.value('openai')).toBe(OPENAI);
    expect(await src.value('google')).toBeUndefined();
    expect(src.nameOf('google')).toBe('Google');
  });
});

describe('a real turn', () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'ancile-key-'));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
  });

  async function turn(choose: boolean, keepOpen = false) {
    const spawned: { cmd: string; env: Record<string, string | undefined> | undefined }[] = [];
    const registry = new EngineRegistry({
      state: new MemoryEngineState(),
      dir: join(dir, 'engines'),
      catalogue: CATALOGUE,
      overrides: { deepseek: { path: FAKE, cmd: process.execPath, prefix: [FAKE, 'chat'] } },
      spawn: async () => ok('dsh 0.2.2-rc.1\n'),
      ttlMs: 0,
      keys: keySource({ deepseek: 'ds-made-up-key-for-the-test' }),
    });
    if (choose) await registry.setStoredKey('deepseek', 'deepseek');
    const threads = new MemoryThreadRepo();
    const runs = new MemoryRunStore();
    const events = new MemoryRunEventLog();
    const perms = new MemoryPermissionStore();
    const live = new AcpLive({
      workspaceId: WS,
      userId: 'usr_1',
      registry,
      threads,
      runs,
      events,
      worker: { kick: () => undefined },
      permissions: perms,
      gateFor: (root) => createGate({ policy: new BuiltinPolicy(), store: perms, workspaceRoot: root }),
      folderFor: async () => dir,
      stopGraceMs: 150,
      idleCloseMs: 60_000,
      clientOptions: {
        spawn: (spec) => {
          spawned.push({ cmd: spec.cmd, env: spec.env });
          return spawnEngine(spec);
        },
      },
    });
    await threads.createThread({
      id: 'thr_1',
      workspace_id: WS,
      title: 'An engine thread',
      notebook_id: null,
      settings: { model: 'acp/deepseek' },
    });
    const sent = await live.send('thr_1', {
      engineId: 'deepseek',
      text: 'hi',
      idempotency_key: 'key-00000001',
    });
    const run = (await runs.get(sent.run_id)) as NonNullable<Awaited<ReturnType<typeof runs.get>>>;
    const ctx: RunContext = {
      run,
      events,
      signal: new AbortController().signal,
      checkpoint: async () => undefined,
      once: async (_seq, _kind, _input, effect) => effect(),
    };
    const out = await live.handler().execute(ctx);
    if (!keepOpen) live.stop();
    return { out, spawned, registry, live };
  }

  it('starts the engine without a key by default, and with exactly the chosen one after it is chosen', async () => {
    const off = await turn(false);
    expect(off.out).toEqual({ kind: 'done' });
    expect(off.spawned).toHaveLength(1);
    expect(Object.keys(off.spawned[0]?.env ?? {})).not.toContain('DEEPSEEK_API_KEY');
    expect(
      Object.keys(engineEnv(process.env, off.spawned[0]?.env)).filter((n) => /KEY|TOKEN/i.test(n)),
    ).toEqual([]);

    const on = await turn(true);
    expect(on.out).toEqual({ kind: 'done' });
    expect(on.spawned[0]?.env).toEqual({ DEEPSEEK_API_KEY: 'ds-made-up-key-for-the-test' });
    expect(
      Object.keys(engineEnv(process.env, on.spawned[0]?.env)).filter((n) => /KEY|TOKEN/i.test(n)),
    ).toEqual(['DEEPSEEK_API_KEY']);
  });

  it('closes an idle engine when the choice changes, so the old key is not kept in a running process', async () => {
    const t = await turn(true, true);
    try {
      expect(t.live.openCount()).toBe(1);
      await t.registry.setStoredKey('deepseek', null);
      expect(t.live.openCount()).toBe(0);
    } finally {
      t.live.stop();
    }
  });
});

describe('the engines the tests know', () => {
  it('has the shapes the checks above depend on', () => {
    expect(DEEPSEEK.stored_key?.env).toBe('DEEPSEEK_API_KEY');
    expect(CODEX.fallback?.stored_key?.env).toBe(CODEX.stored_key?.env);
    expect(GEMINI.terms.login?.allowed.some((a) => a.env === GEMINI.stored_key?.env)).toBe(true);
  });
});
