/**
 * ------------------------------------------------------------------
 *  Title    |  EH1b: every engine's handshake, and sign-in through the terminal
 *  Ref      |  EH1b §1, §2 · services/core/src/acp/signin.ts
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Each engine in the catalogue meets a fake agent shaped
 *           |  like its maker's documented handshake (its auth methods,
 *           |  a terminal method only when Ancile says it can run one),
 *           |  and the sign-in takes the path its maker allows: an
 *           |  allowed key, a terminal tab, a window of its own, or
 *           |  nothing. A sign-in in the terminal that exits 0, exits
 *           |  1, or is closed early ends as the card says. No real
 *           |  engine runs and nothing is signed in to anything.
 * ------------------------------------------------------------------
 */

import { fileURLToPath } from 'node:url';
import type { TerminalInfo } from '@nvx/contracts';
import { describe, expect, it } from 'vitest';
import { CATALOGUE, type EngineDefinition } from '../../src/acp/catalog';
import type { EngineKeySource } from '../../src/acp/engine-key';
import { EngineRegistry, MemoryEngineState } from '../../src/acp/registry';
import { checkSignIn, type SignInTerminal, signIn } from '../../src/acp/signin';
import type { Located } from '../../src/claudecode/cli';
import { configureChildEnvPass } from '../../src/permissions/childEnv';
import type { ProgramSpec } from '../../src/terminal/manager';
import { TerminalManager } from '../../src/terminal/manager';
import { gateIn } from '../redteam/harness';
import { FakeHelper } from '../terminal/fake-helper';

const FAKE = fileURLToPath(new URL('./fake-agent.mjs', import.meta.url));
const ok = (stdout: string) => ({ code: 0, stdout, stderr: '', timedOut: false });
const pinOf = (id: string) => CATALOGUE.find((d) => d.id === id)?.pin ?? '0.0.0';

/** GH1d: one saved Google key (made up), the only way a key reaches Gemini CLI now. */
const GOOGLE_KEY: EngineKeySource = {
  saved: async () => [{ id: 'google', name: 'Google' }],
  nameOf: () => 'Google',
  value: async (id) => (id === 'google' ? 'AIza-made-up-key-for-the-test' : undefined),
};

function setup(opts: { env?: Record<string, string>; signedIn?: boolean; keys?: EngineKeySource } = {}) {
  const located: Record<string, Located> = {};
  for (const d of CATALOGUE)
    located[d.id] = {
      path: FAKE,
      cmd: process.execPath,
      prefix: [FAKE, `profile:${d.id}${opts.signedIn ? ':in' : ''}`],
    };
  const registry = new EngineRegistry({
    state: new MemoryEngineState(),
    dir: '/nowhere',
    env: { PATH: '', ...opts.env },
    overrides: located,
    // Each engine answers --version with its own pin, as the real one would at the pinned version.
    spawn: async (_cmd, args) => {
      const p = /profile:([a-z]+)/.exec(args.join(' '))?.[1] ?? 'deepseek';
      return ok(`${p} ${pinOf(p)}`);
    },
    ttlMs: 0,
    ...(opts.keys && { keys: opts.keys }),
  });
  const opened: ProgramSpec[] = [];
  const terminal: SignInTerminal = {
    openProgram: async (p) => {
      opened.push(p);
      return { id: `term_${opened.length}` } as TerminalInfo;
    },
  };
  const signedIn = (id: string, yes: boolean) => {
    (located[id] as Located).prefix = [FAKE, `profile:${id}${yes ? ':in' : ''}`];
  };
  return { registry, terminal, opened, located, signedIn };
}

const until = async (pred: () => boolean | Promise<boolean>, ms = 8_000) => {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    if (await pred()) return;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error('condition never held');
};

const card = async (r: EngineRegistry, id: string) => (await r.cards()).find((c) => c.id === id);

/** What each engine's sign-in does with the handshake its maker documents. */
const EXPECT: Record<
  string,
  'none' | 'own-command' | 'other-command' | 'terminal-method' | 'window' | 'not-pinned' | 'key' | 'native'
> = {
  deepseek: 'none',
  copilot: 'own-command',
  cursor: 'not-pinned',
  // EH1c: Codex is native (its own app-server); its sign-in is tested against the fake app-server in test/native.
  codex: 'native',
  gemini: 'key',
  opencode: 'terminal-method',
  goose: 'terminal-method',
  qwen: 'own-command',
  kimi: 'own-command',
  amp: 'terminal-method',
  droid: 'own-command',
  cline: 'terminal-method',
  vibe: 'other-command',
};

describe('every engine in the catalogue', () => {
  it('has an expectation here, so a new engine cannot arrive untested', () => {
    expect(Object.keys(EXPECT).sort()).toEqual(CATALOGUE.map((d) => d.id).sort());
  });

  for (const def of CATALOGUE as EngineDefinition[]) {
    it(`${def.name}: handshake, auth methods and the sign-in its maker allows`, async () => {
      const { registry, terminal, opened } = setup({ keys: GOOGLE_KEY });
      if (def.terms.verdict === 'unclear') await registry.acceptTerms(def.id);
      // GH1d: Gemini CLI's allowed login is a key, and a key reaches it only when the person chose a stored one.
      if (def.id === 'gemini') await registry.setStoredKey('gemini', 'google');
      const want = EXPECT[def.id];
      if (want === 'native') {
        expect(def.native).toBe('codex');
        expect(def.signIn?.command).toEqual(['codex', 'login']);
        return;
      }
      if (want === 'not-pinned') {
        await expect(signIn(registry, def.id, { cwd: process.cwd(), terminal })).rejects.toMatchObject({
          code: 'engine.version_not_pinned',
        });
        return;
      }
      const out = await signIn(registry, def.id, { cwd: process.cwd(), terminal });
      switch (want) {
        case 'none':
          expect(out).toMatchObject({ status: 'done' });
          expect((await card(registry, def.id))?.sign_in).toBe('not_needed');
          break;
        case 'key':
        case 'window':
          expect(out).toMatchObject({ status: 'done', note: expect.stringContaining('signed in') });
          expect(opened).toHaveLength(0);
          break;
        case 'own-command': {
          // The maker's documented command, run as the engine's own program (located), in a terminal tab.
          expect(out).toMatchObject({ status: 'in_terminal', terminal_id: 'term_1' });
          const p = opened[0] as ProgramSpec;
          expect(p.cmd).toBe(process.execPath);
          expect(p.args.slice(0, 2)).toEqual([FAKE, `profile:${def.id}`]);
          expect(p.args.slice(2)).toEqual(def.signIn?.command.slice(1));
          expect(p.title).toBe(`Sign in to ${def.name}`);
          expect((await card(registry, def.id))?.signing_in).toMatchObject({
            state: 'running',
            terminal_id: 'term_1',
          });
          break;
        }
        case 'other-command': {
          const p = opened[0] as ProgramSpec;
          expect(out.status).toBe('in_terminal');
          expect([p.cmd, ...p.args]).toEqual(def.signIn?.command);
          break;
        }
        case 'terminal-method': {
          // The protocol's own terminal sign-in: the engine's invocation plus the method's arguments.
          const p = opened[0] as ProgramSpec;
          expect(out.status).toBe('in_terminal');
          expect(p.cmd).toBe(process.execPath);
          expect(p.args.slice(0, 2)).toEqual([FAKE, `profile:${def.id}`]);
          expect(p.args.length).toBeGreaterThan(2);
          break;
        }
      }
    });
  }

  it('says it can run a terminal sign-in only when this Core has a terminal to run it in', async () => {
    const { registry, terminal, opened } = setup();
    // No terminal: Ancile does not offer one, so the engine lists no terminal method and nothing opens.
    expect(await signIn(registry, 'opencode', { cwd: process.cwd(), terminal: null })).toMatchObject({
      status: 'done',
    });
    expect(opened).toHaveLength(0);
    // With one, the engine lists its terminal method and it runs in a tab.
    expect(await signIn(registry, 'opencode', { cwd: process.cwd(), terminal })).toMatchObject({
      status: 'in_terminal',
    });
  });
});

describe('Gemini CLI and a Google login', () => {
  it('is against its terms without a key or Vertex set up, and starts nothing', async () => {
    const { registry, terminal } = setup();
    expect(await card(registry, 'gemini')).toMatchObject({
      state: 'against_terms',
      terms: { verdict: 'against', words: expect.stringContaining('violation') },
    });
    await expect(signIn(registry, 'gemini', { cwd: process.cwd(), terminal })).rejects.toMatchObject({
      code: 'engine.against_terms',
    });
  });

  it('with Vertex set up it is allowed, and a session starts with Vertex, never the Google login', async () => {
    // GH1b: only what the engine will really get counts, so the switch must be one the person lets through.
    configureChildEnvPass(['GOOGLE_GENAI_USE_VERTEXAI']);
    try {
      const { registry, terminal } = setup({ env: { GOOGLE_GENAI_USE_VERTEXAI: 'true' } });
      expect(await card(registry, 'gemini')).toMatchObject({ terms: { verdict: 'conditions' } });
      const used = await registry.usable('gemini', { ignoreSignIn: true });
      expect(used.login).toMatchObject({ method: 'vertex-ai' });
      expect(await signIn(registry, 'gemini', { cwd: process.cwd(), terminal })).toMatchObject({
        status: 'done',
      });
    } finally {
      configureChildEnvPass([]);
    }
  });

  it('a Vertex switch in Core’s shell that the person did not let through does not count: the engine would not see it', async () => {
    const { registry } = setup({
      env: { GOOGLE_GENAI_USE_VERTEXAI: 'true', GEMINI_API_KEY: 'in-the-shell-only' },
    });
    expect(await card(registry, 'gemini')).toMatchObject({ state: 'against_terms' });
  });

  it('a stored key counts: Gemini CLI starts with it, signed in with the key and never the Google login', async () => {
    const { registry, terminal } = setup({ keys: GOOGLE_KEY });
    expect(await card(registry, 'gemini')).toMatchObject({ state: 'against_terms' });
    await registry.setStoredKey('gemini', 'google');
    const used = await registry.usable('gemini', { ignoreSignIn: true });
    expect(used.login).toMatchObject({ method: 'gemini-api-key' });
    expect(used.keyEnv).toEqual({ GEMINI_API_KEY: 'AIza-made-up-key-for-the-test' });
    // The sign-in terminal program is started from `env`, which holds no key.
    expect(Object.keys(used.env)).not.toContain('GEMINI_API_KEY');
    expect(await signIn(registry, 'gemini', { cwd: process.cwd(), terminal })).toMatchObject({
      status: 'done',
    });
  });

  it('after Use anyway, the Google login is offered, and the words the person saw are kept', async () => {
    const { registry, terminal } = setup();
    await registry.acceptTerms('gemini');
    expect(await card(registry, 'gemini')).toMatchObject({ terms: { accepted: true } });
    expect((await registry.usable('gemini', { ignoreSignIn: true })).login).toBeNull();
    expect(await signIn(registry, 'gemini', { cwd: process.cwd(), terminal })).toMatchObject({
      status: 'done',
    });
  });
});

describe('a sign-in in the terminal', () => {
  it('exits 0: the card checks again and says signed in', async () => {
    const { registry, terminal, opened, signedIn } = setup();
    await signIn(registry, 'copilot', { cwd: process.cwd(), terminal });
    expect((await card(registry, 'copilot'))?.signing_in?.state).toBe('running');
    signedIn('copilot', true); // the person finished signing in, in the tab
    opened[0]?.onExit?.(0, false);
    await until(async () => (await card(registry, 'copilot'))?.sign_in === 'signed_in');
    expect(await card(registry, 'copilot')).toMatchObject({
      signing_in: null,
      last_sign_in: { state: 'done', exit_code: 0, terminal_id: 'term_1' },
      sign_in: 'signed_in',
    });
  });

  it('exits 1: the card says it failed and, asked again, that the engine is signed out', async () => {
    const { registry, terminal, opened } = setup();
    await signIn(registry, 'kimi', { cwd: process.cwd(), terminal });
    opened[0]?.onExit?.(1, false);
    await until(async () => (await card(registry, 'kimi'))?.sign_in === 'signed_out');
    expect((await card(registry, 'kimi'))?.last_sign_in).toMatchObject({ state: 'failed', exit_code: 1 });
  });

  it('closed early: the card says so and its sign-in state does not change', async () => {
    const { registry, terminal, opened } = setup();
    let changed = 0;
    await signIn(registry, 'qwen', { cwd: process.cwd(), terminal, changed: () => changed++ });
    const before = (await card(registry, 'qwen'))?.sign_in;
    opened[0]?.onExit?.(null, true);
    expect(await card(registry, 'qwen')).toMatchObject({
      signing_in: null,
      last_sign_in: { state: 'closed', exit_code: null },
      sign_in: before,
    });
    expect(changed).toBeGreaterThan(0);
  });

  it('a second press while one runs points at the same tab', async () => {
    const { registry, terminal, opened } = setup();
    await registry.acceptTerms('droid'); // unclear: confirmed once
    await signIn(registry, 'droid', { cwd: process.cwd(), terminal });
    const again = await signIn(registry, 'droid', { cwd: process.cwd(), terminal });
    expect(again).toMatchObject({ status: 'in_terminal', terminal_id: 'term_1' });
    expect(opened).toHaveLength(1);
  });

  it('runs in a real terminal tab: the helper starts the program with argv, and its exit is read', async () => {
    const { registry, signedIn } = setup();
    const helper = new FakeHelper();
    const gate = await gateIn('balanced');
    const terminals = new TerminalManager({
      helper,
      gateFor: () => gate,
      folderFor: async () => null,
      dataDir: '/data',
      identity: { userId: 'u', workspaceId: 'w' },
      platform: 'linux',
      env: { SHELL: '/bin/sh', HOME: '/home/t' },
      home: () => '/home/t',
      isDir: () => true,
      writeFiles: false,
    });
    const out = await signIn(registry, 'copilot', { cwd: process.cwd(), terminal: terminals });
    const id = out.terminal_id as string;
    expect(terminals.get(id)).toMatchObject({ kind: 'signin', engine_id: 'copilot', state: 'running' });
    expect(helper.opened[0]).toMatchObject({ shell: process.execPath, cwd: process.cwd() });
    signedIn('copilot', true);
    helper.exit(id, 0);
    await until(async () => (await card(registry, 'copilot'))?.sign_in === 'signed_in');
  });
});

describe('checking again', () => {
  it('opens a session in an empty folder of Ancile’s and sends no prompt', async () => {
    const { registry, signedIn } = setup();
    await checkSignIn(registry, 'copilot', { cwd: process.cwd() });
    expect((await card(registry, 'copilot'))?.sign_in).toBe('signed_out');
    signedIn('copilot', true);
    await checkSignIn(registry, 'copilot', { cwd: process.cwd() });
    expect((await card(registry, 'copilot'))?.sign_in).toBe('signed_in');
    // An engine with no sign-in at all needs none.
    await checkSignIn(registry, 'deepseek', { cwd: process.cwd() });
    expect((await card(registry, 'deepseek'))?.sign_in).toBe('not_needed');
  });
});
