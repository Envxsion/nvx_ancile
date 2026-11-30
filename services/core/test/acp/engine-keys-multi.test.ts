/**
 * GH1f: engines that use several providers (goose, OpenCode) take any saved key, more than one, each under its
 * provider's own variable name. Through the real entry points: the registry (usable, cards, setStoredKeys), the routes,
 * the real spawn path (a real child process, and a real turn against the fake agent). Made-up keys only; nothing is
 * installed, signed in or spent.
 *
 * What it proves: off by default (nothing chosen, nothing passes, even with keys in Core's own shell); once chosen, the
 * engine's own process gets exactly the chosen variables (and goose's provider switch), under the names its maker's
 * docs give; no other engine gets any of them; a provider with no known variable is refused in plain words; an engine
 * that has one provider keeps the one-key rule; the cards, answers, errors and logs carry names, never a value.
 */
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { CredentialId, EngineCard } from '@nvx/contracts';
import { Hono } from 'hono';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CATALOGUE, GOOSE, OPENCODE } from '../../src/acp/catalog';
import { engineEnv, spawnEngine } from '../../src/acp/client';
import { type EngineKeySource, engineKeySource } from '../../src/acp/engine-key';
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
const V = {
  anthropic: 'sk-ant-made-up-for-the-test',
  openrouter: 'sk-or-made-up-for-the-test',
  openai: 'sk-made-up-openai-for-the-test',
  google: 'AIza-made-up-google-for-the-test',
  mistral: 'made-up-mistral-for-the-test',
  deepseek: 'sk-made-up-deepseek-for-the-test',
  runpod: 'rpa_made_up_runpod_for_the_test',
  hopscotch: 'made-up-hopscotch-for-the-test',
  moonshot: 'sk-made-up-moonshot-for-the-test',
} as const;
const ALL_VALUES = Object.values(V);

const NAMES: Record<string, string> = {
  anthropic: 'Anthropic',
  openrouter: 'OpenRouter',
  openai: 'OpenAI',
  google: 'Google',
  mistral: 'Mistral',
  deepseek: 'DeepSeek',
  runpod: 'RunPod',
  hopscotch: 'Hopscotch',
  moonshot: 'Moonshot',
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

/** What a real child process sees: every variable's name and value, as the engine's own spawn path builds it. */
async function whatTheChildSees(env: Record<string, string>) {
  const script = 'process.stdout.write(JSON.stringify(process.env))';
  const proc = spawnEngine({ cmd: process.execPath, args: ['-e', script], env });
  let out = '';
  proc.child.stdout?.setEncoding('utf8');
  proc.child.stdout?.on('data', (d: string) => {
    out += d;
  });
  await new Promise<void>((resolve) => proc.child.on('exit', () => resolve()));
  return JSON.parse(out) as Record<string, string>;
}

/** The variables a start adds, beyond what the same engine gets with nothing chosen. */
async function addedBy(reg: EngineRegistry, id: string) {
  const u = await reg.usable(id);
  const without = await whatTheChildSees({ ...u.env });
  const withKeys = await whatTheChildSees({ ...u.env, ...u.keyEnv });
  return Object.fromEntries(Object.entries(withKeys).filter(([k, v]) => without[k] !== v));
}

const SHELL_KEYS = {
  ANTHROPIC_API_KEY: 'shell-anthropic-made-up',
  OPENAI_API_KEY: 'shell-openai-made-up',
  OPENROUTER_API_KEY: 'shell-openrouter-made-up',
  GOOGLE_API_KEY: 'shell-google-made-up',
  GEMINI_API_KEY: 'shell-gemini-made-up',
  MISTRAL_API_KEY: 'shell-mistral-made-up',
  GOOSE_PROVIDER: 'shell-provider-made-up',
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

describe('the catalogue says which engines take several keys, and under which names', () => {
  it('goose and OpenCode name a variable for each provider their maker documents', () => {
    expect(GOOSE.stored_keys?.env).toMatchObject({
      anthropic: 'ANTHROPIC_API_KEY',
      openai: 'OPENAI_API_KEY',
      openrouter: 'OPENROUTER_API_KEY',
      google: 'GOOGLE_API_KEY',
      xai: 'XAI_API_KEY',
      mistral: 'MISTRAL_API_KEY',
      deepseek: 'DEEPSEEK_API_KEY',
    });
    expect(OPENCODE.stored_keys?.env).toMatchObject({
      anthropic: 'ANTHROPIC_API_KEY',
      openai: 'OPENAI_API_KEY',
      openrouter: 'OPENROUTER_API_KEY',
      google: 'GOOGLE_GENERATIVE_AI_API_KEY',
      moonshot: 'MOONSHOT_API_KEY',
      huggingface: 'HF_TOKEN',
    });
    // goose also needs to be told which provider to use; OpenCode finds the keys itself.
    expect(GOOSE.stored_keys?.provider?.env).toBe('GOOSE_PROVIDER');
    expect(OPENCODE.stored_keys?.provider ?? null).toBeNull();
  });

  it('keeps a single variable per provider, and never both the one-key and the several-keys form', () => {
    for (const d of CATALOGUE) {
      expect(!!d.stored_key && !!d.stored_keys, d.id).toBe(false);
      const names = Object.values(d.stored_keys?.env ?? {});
      expect(new Set(names).size, d.id).toBe(names.length);
    }
    // The single-provider engines keep what GH1d gave them.
    expect(CATALOGUE.find((d) => d.id === 'gemini')?.stored_key).toEqual({
      env: 'GEMINI_API_KEY',
      from: ['google'],
    });
    // An engine with no documented variable takes no key from NVX Ancile.
    for (const id of ['cline', 'amp', 'droid', 'cursor', 'qwen']) {
      const d = CATALOGUE.find((x) => x.id === id);
      expect(d?.stored_key ?? null, id).toBeNull();
      expect(d?.stored_keys ?? null, id).toBeNull();
    }
  });
});

describe('off by default', () => {
  it('hands goose and OpenCode nothing when nothing is chosen, even with keys in Core’s own shell', async () => {
    const reg = readyRegistry(keySource(V));
    for (const id of ['goose', 'opencode']) {
      expect(await addedBy(reg, id), id).toEqual({});
      const seen = await whatTheChildSees({ ...(await reg.usable(id)).env });
      for (const n of Object.keys(SHELL_KEYS)) expect(Object.keys(seen), `${id} ${n}`).not.toContain(n);
    }
  });

  it('still hands nothing when the registry has no key source at all', async () => {
    const reg = readyRegistry(undefined);
    expect(await reg.keyEnv('goose')).toEqual({});
    await expect(reg.setStoredKeys('goose', ['openrouter'])).rejects.toMatchObject({
      code: 'engine.key_not_saved',
    });
  });
});

describe('once chosen: exactly the chosen variables, to that engine only', () => {
  it('gives goose’s own process each chosen key under its provider’s name, and sets its provider from the first', async () => {
    const reg = readyRegistry(keySource(V));
    await reg.setStoredKeys('goose', ['openrouter', 'anthropic']);
    expect(await addedBy(reg, 'goose')).toEqual({
      OPENROUTER_API_KEY: V.openrouter,
      ANTHROPIC_API_KEY: V.anthropic,
      GOOSE_PROVIDER: 'openrouter',
    });
  });

  it('gives OpenCode exactly the chosen keys, under the names models.dev lists, and no provider variable', async () => {
    const reg = readyRegistry(keySource(V));
    await reg.setStoredKeys('opencode', ['google', 'openai', 'moonshot']);
    expect(await addedBy(reg, 'opencode')).toEqual({
      GOOGLE_GENERATIVE_AI_API_KEY: V.google,
      OPENAI_API_KEY: V.openai,
      MOONSHOT_API_KEY: V.moonshot,
    });
  });

  it('keeps one key off every other engine, and each engine’s choice to itself', async () => {
    const reg = readyRegistry(keySource(V));
    await reg.setStoredKeys('goose', ['openrouter', 'anthropic']);
    await reg.setStoredKeys('opencode', ['openai']);
    for (const d of CATALOGUE) {
      if (d.id === 'goose' || d.id === 'opencode') continue;
      expect(await reg.keyEnv(d.id), d.id).toEqual({});
    }
    expect(await addedBy(reg, 'opencode')).toEqual({ OPENAI_API_KEY: V.openai });
    expect(await addedBy(reg, 'goose')).not.toHaveProperty('OPENAI_API_KEY');
  });

  it('keeps the keys out of the terminal tab and the engine’s tool commands', async () => {
    const reg = readyRegistry(keySource(V));
    await reg.setStoredKeys('goose', ['openrouter', 'anthropic']);
    const u = await reg.usable('goose');
    expect(JSON.stringify(u.env)).not.toMatch(/OPENROUTER|ANTHROPIC|GOOSE_PROVIDER|made-up/);
    expect(Object.keys(engineEnv(process.env, u.env)).filter((n) => /KEY|TOKEN|PROVIDER/i.test(n))).toEqual(
      [],
    );
  });

  it('turning it off hands nothing again, and the order is the person’s', async () => {
    const reg = readyRegistry(keySource(V));
    await reg.setStoredKeys('goose', ['anthropic', 'openrouter']);
    expect((await reg.keyEnv('goose')).GOOSE_PROVIDER).toBe('anthropic');
    await reg.setStoredKeys('goose', ['openrouter', 'anthropic', 'openrouter']);
    // A key chosen twice counts once; the first one chosen sets goose’s provider.
    expect((await reg.keyEnv('goose')).GOOSE_PROVIDER).toBe('openrouter');
    await reg.setStoredKeys('goose', []);
    expect(await reg.keyEnv('goose')).toEqual({});
  });

  it('hands nothing for a key that is no longer saved; goose’s provider moves to the next key, and the card says so', async () => {
    const saved: Record<string, string> = { openrouter: V.openrouter, anthropic: V.anthropic };
    const reg = readyRegistry(keySource(saved));
    await reg.setStoredKeys('goose', ['openrouter', 'anthropic']);
    delete saved.openrouter;
    expect(await reg.keyEnv('goose')).toEqual({
      ANTHROPIC_API_KEY: V.anthropic,
      GOOSE_PROVIDER: 'anthropic',
    });
    const card = (await reg.cards(true)).find((c) => c.id === 'goose') as EngineCard;
    expect(card.stored_keys?.chosen).toEqual([
      { id: 'openrouter', name: 'OpenRouter', env: 'OPENROUTER_API_KEY', missing: true },
      { id: 'anthropic', name: 'Anthropic', env: 'ANTHROPIC_API_KEY', missing: false },
    ]);
    expect(card.stored_keys?.provider).toEqual({
      env: 'GOOSE_PROVIDER',
      value: 'anthropic',
      from: 'anthropic',
    });
    delete saved.anthropic;
    expect(await reg.keyEnv('goose')).toEqual({});
    expect(
      ((await reg.cards(true)).find((c) => c.id === 'goose') as EngineCard).stored_keys?.provider,
    ).toBeNull();
  });
});

describe('what is refused, in plain words', () => {
  it('a saved key whose provider this engine has no known variable for is refused, by name, and nothing is chosen', async () => {
    const reg = readyRegistry(keySource(V));
    for (const [id, key] of [
      ['goose', 'runpod'],
      ['goose', 'hopscotch'],
      ['goose', 'moonshot'],
      ['opencode', 'runpod'],
      ['opencode', 'hopscotch'],
    ] as const) {
      const e = await reg.setStoredKeys(id, ['openrouter', key]).catch((x: unknown) => x);
      expect(e, `${id} ${key}`).toMatchObject({ code: 'engine.key_no_variable', status: 400 });
      const text = JSON.stringify(e) + String((e as Error).message);
      expect(text).toContain(NAMES[key] as string);
      for (const v of ALL_VALUES) expect(text).not.toContain(v);
      // The whole choice is refused: the OpenRouter key beside it was not taken either.
      expect(await reg.keyEnv(id)).toEqual({});
    }
  });

  it('a key that is not saved is refused, and so is an engine that does not exist', async () => {
    const reg = readyRegistry(keySource({ openrouter: V.openrouter }));
    await expect(reg.setStoredKeys('goose', ['anthropic'])).rejects.toMatchObject({
      code: 'engine.key_not_saved',
    });
    await expect(reg.setStoredKeys('nothing', [])).rejects.toMatchObject({ code: 'engine.unknown' });
  });

  it('an engine with one provider keeps the one-key rule: one key, the one its entry names', async () => {
    const reg = readyRegistry(keySource(V));
    await expect(reg.setStoredKeys('gemini', ['google', 'openai'])).rejects.toMatchObject({
      code: 'engine.key_too_many',
      status: 400,
    });
    await expect(reg.setStoredKeys('gemini', ['openai'])).rejects.toMatchObject({
      code: 'engine.key_wrong_kind',
    });
    await expect(reg.setStoredKeys('cursor', ['openai'])).rejects.toMatchObject({
      code: 'engine.key_unsupported',
    });
    // One key through the several-keys form is the one-key choice; an empty list turns it off.
    await reg.setStoredKeys('gemini', ['google']);
    expect(await reg.keyEnv('gemini')).toEqual({ GEMINI_API_KEY: V.google });
    await reg.setStoredKeys('gemini', []);
    expect(await reg.keyEnv('gemini')).toEqual({});
    // And the one-key form on goose is a list of one.
    await reg.setStoredKey('goose', 'openrouter');
    expect(await reg.keyEnv('goose')).toEqual({
      OPENROUTER_API_KEY: V.openrouter,
      GOOSE_PROVIDER: 'openrouter',
    });
  });
});

describe('the cards and the routes', () => {
  function app(keys = keySource(V)) {
    const registry = readyRegistry(keys);
    const a = new Hono<AppEnv>();
    a.onError(errorHandler);
    a.route('/', acpEngineRoutes({ registry: () => registry, scratchDir: async () => process.cwd() }));
    return { a, registry };
  }
  const cardsOf = async (res: Response) => ((await res.json()) as { items: EngineCard[] }).items;

  it('lists every saved key goose can use with its variable, names only; a key with no variable is not offered', async () => {
    const { a } = app();
    const items = await cardsOf(await a.request('/engines/cards'));
    const goose = items.find((c) => c.id === 'goose') as EngineCard;
    expect(goose.stored_key ?? null).toBeNull();
    expect(goose.stored_keys?.chosen).toEqual([]);
    expect(goose.stored_keys?.provider).toBeNull();
    const ids = goose.stored_keys?.choices.map((c) => c.id);
    expect(ids).toEqual(
      expect.arrayContaining(['anthropic', 'openrouter', 'openai', 'google', 'mistral', 'deepseek']),
    );
    expect(ids).not.toContain('runpod');
    expect(ids).not.toContain('hopscotch');
    expect(goose.stored_keys?.choices.find((c) => c.id === 'google')).toEqual({
      id: 'google',
      name: 'Google',
      env: 'GOOGLE_API_KEY',
    });
    const opencode = items.find((c) => c.id === 'opencode') as EngineCard;
    expect(opencode.stored_keys?.choices.find((c) => c.id === 'google')?.env).toBe(
      'GOOGLE_GENERATIVE_AI_API_KEY',
    );
    // An engine with one provider keeps its card the way GH1d made it, and one with no key has neither.
    expect((items.find((c) => c.id === 'gemini') as EngineCard).stored_keys ?? null).toBeNull();
    expect((items.find((c) => c.id === 'gemini') as EngineCard).stored_key).toMatchObject({
      env: 'GEMINI_API_KEY',
    });
    expect((items.find((c) => c.id === 'cline') as EngineCard).stored_keys ?? null).toBeNull();
  });

  it('chooses several by id, answers with the cards, and never carries a value', async () => {
    const { a } = app();
    const res = await post(a, '/engines/goose/key', { keys: ['openrouter', 'anthropic'] });
    expect(res.status).toBe(200);
    const text = await res.text();
    const goose = (JSON.parse(text) as { items: EngineCard[] }).items.find(
      (c) => c.id === 'goose',
    ) as EngineCard;
    expect(goose.stored_keys?.chosen.map((c) => c.id)).toEqual(['openrouter', 'anthropic']);
    expect(goose.stored_keys?.provider).toEqual({
      env: 'GOOSE_PROVIDER',
      value: 'openrouter',
      from: 'openrouter',
    });
    for (const t of [text, await (await a.request('/engines/cards')).text()]) {
      for (const v of ALL_VALUES) expect(t).not.toContain(v);
    }
    const off = await post(a, '/engines/goose/key', { keys: [] });
    expect(((await cardsOf(off)).find((c) => c.id === 'goose') as EngineCard).stored_keys?.chosen).toEqual(
      [],
    );
  });

  it('refuses plainly, with documented codes, and never repeats a value', async () => {
    const { a } = app(keySource({ openrouter: V.openrouter, runpod: V.runpod, google: V.google }));
    const cases: [string, unknown, number, string][] = [
      ['/engines/goose/key', { keys: ['runpod'] }, 400, 'engine.key_no_variable'],
      ['/engines/goose/key', { keys: ['anthropic'] }, 409, 'engine.key_not_saved'],
      ['/engines/gemini/key', { keys: ['google', 'openrouter'] }, 400, 'engine.key_too_many'],
      ['/engines/cursor/key', { keys: ['google'] }, 400, 'engine.key_unsupported'],
      ['/engines/nothing/key', { keys: [] }, 404, 'engine.unknown'],
    ];
    for (const [path, body, status, code] of cases) {
      const res = await post(a, path, body);
      const text = await res.text();
      expect(res.status, path).toBe(status);
      expect(text, path).toContain(code);
      for (const v of ALL_VALUES) expect(text, path).not.toContain(v);
    }
    // A value is not a key id, a list is not a key beside it, and nothing else is accepted.
    expect((await post(a, '/engines/goose/key', { keys: [V.openrouter] })).status).toBe(400);
    expect((await post(a, '/engines/goose/key', { keys: ['openrouter'], key: 'openrouter' })).status).toBe(
      400,
    );
    expect((await post(a, '/engines/goose/key', { keys: ['openrouter'], value: V.openrouter })).status).toBe(
      400,
    );
    expect((await post(a, '/engines/goose/key', { keys: 'openrouter' })).status).toBe(400);
  });

  it('is still the paired browser’s alone', () => {
    expect(accessFor('POST', '/api/v1/engines/goose/key')).toBe('session');
  });
});

describe('what is written down', () => {
  it('writes no value to a log: choosing, starting and turning off say only the keys’ ids', async () => {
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
      const reg = readyRegistry(keySource(V));
      await reg.setStoredKeys('goose', ['openrouter', 'anthropic']);
      await reg.usable('goose');
      await reg.cards(true, { usage: true });
      await expect(reg.setStoredKeys('goose', ['runpod'])).rejects.toBeDefined();
      await reg.setStoredKeys('goose', []);
    } finally {
      process.stdout.write = out;
      process.stderr.write = err;
    }
    const all = lines.join('');
    expect(all).toContain('the person chose stored keys for an engine');
    for (const v of ALL_VALUES) expect(all).not.toContain(v);
  });

  it('reads the saved keys from the secret store by name, and a key with no known variable is never read', async () => {
    const store = new MemorySecretStore(new SecretBox(randomBytes(32).toString('base64')));
    await store.seed('OPENROUTER_API_KEY', V.openrouter);
    await store.seed('ANTHROPIC_API_KEY', V.anthropic);
    const reg = readyRegistry(engineKeySource(store));
    await reg.setStoredKeys('goose', ['anthropic', 'openrouter']);
    expect(await reg.keyEnv('goose')).toEqual({
      ANTHROPIC_API_KEY: V.anthropic,
      OPENROUTER_API_KEY: V.openrouter,
      GOOSE_PROVIDER: 'anthropic',
    });
  });
});

describe('a real turn', () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'ancile-keys-'));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
  });

  async function turn(choose: CredentialId[], keepOpen = false) {
    const spawned: { env: Record<string, string | undefined> | undefined }[] = [];
    const registry = new EngineRegistry({
      state: new MemoryEngineState(),
      dir: join(dir, 'engines'),
      catalogue: CATALOGUE,
      overrides: { goose: { path: FAKE, cmd: process.execPath, prefix: [FAKE, 'chat'] } },
      spawn: async () => ok('goose 1.57.0\n'),
      ttlMs: 0,
      keys: keySource(V),
    });
    if (choose.length) await registry.setStoredKeys('goose', choose);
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
          spawned.push({ env: spec.env });
          return spawnEngine(spec);
        },
      },
    });
    await threads.createThread({
      id: 'thr_1',
      workspace_id: WS,
      title: 'An engine thread',
      notebook_id: null,
      settings: { model: 'acp/goose' },
    });
    const sent = await live.send('thr_1', { engineId: 'goose', text: 'hi', idempotency_key: 'key-00000001' });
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

  it('starts goose without a key by default, and with exactly the chosen keys and its provider once they are chosen', async () => {
    const off = await turn([]);
    expect(off.out).toEqual({ kind: 'done' });
    expect(off.spawned[0]?.env ?? {}).toEqual({});

    const on = await turn(['openrouter', 'anthropic']);
    expect(on.out).toEqual({ kind: 'done' });
    expect(on.spawned[0]?.env).toEqual({
      OPENROUTER_API_KEY: V.openrouter,
      ANTHROPIC_API_KEY: V.anthropic,
      GOOSE_PROVIDER: 'openrouter',
    });
    expect(
      Object.keys(engineEnv(process.env, on.spawned[0]?.env))
        .filter((n) => /KEY|TOKEN|PROVIDER/i.test(n))
        .sort(),
    ).toEqual(['ANTHROPIC_API_KEY', 'GOOSE_PROVIDER', 'OPENROUTER_API_KEY']);
  });

  it('closes an idle goose when the choice changes, so an old key is not kept in a running process', async () => {
    const t = await turn(['openrouter'], true);
    try {
      expect(t.live.openCount()).toBe(1);
      await t.registry.setStoredKeys('goose', ['openrouter', 'anthropic']);
      expect(t.live.openCount()).toBe(0);
    } finally {
      t.live.stop();
    }
  });
});
