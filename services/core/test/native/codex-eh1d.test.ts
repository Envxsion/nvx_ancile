/**
 * EH1d: the code study's fixes to the Codex adapter, from fake-codex recordings: the reviewer pinned to the person,
 * the trust entry, the workspace sandbox with the network on, network and MCP asks, Codex's own reviewer, the
 * sandbox rerun, reads settled by rule, an ask Codex settles itself, retries, billing that follows the account, the
 * models, rules and hooks on the card, and Codex's own sign-in. No Codex runs; nothing is fetched or spent.
 */
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CODEX } from '../../src/acp/catalog';
import { denyHost, endCodexLogin, signIn } from '../../src/acp/signin';
import {
  billingOfAccount,
  CodexClient,
  networkAsk,
  readsOfActions,
  trustRoots,
} from '../../src/native/codex';
import { type CodexHarness, codexHarness, FAKE_CODEX, until } from './harness';

let h: CodexHarness;

beforeEach(async () => {
  h = await codexHarness();
});

afterEach(async () => {
  endCodexLogin('codex');
  await h.close();
});

const card = async () => (await h.registry.cards()).find((c) => c.id === 'codex');

describe('every thread is set up the way it was designed', () => {
  it('pins the reviewer to the person, passes an untrusted trust entry, and runs turns with the network on', async () => {
    // The fake refuses a thread or a turn without these (approvalsReviewer user; workspaceWrite with network).
    const sent = await h.send('Say hello', 'key-d0000001');
    expect(await h.execute(sent.run_id)).toEqual({ kind: 'done' });
    // Codex's documented side effect, starting a thread in an untrusted folder, never happened.
    expect(existsSync(join(h.home, 'config.toml'))).toBe(false);
  });

  it('the trust entry is what stops the write: without it, Codex marks the folder trusted', async () => {
    const c = await CodexClient.start(
      { cmd: process.execPath, args: [FAKE_CODEX, 'chat', h.dir, h.home] },
      denyHost,
      CODEX.capabilities,
      'Codex',
      { pin: '0.167.0' },
    );
    // The same client with the entry left out of its one config spot.
    c.threadConfig = () => ({});
    try {
      await c.newSession(h.dir);
      expect(await readFile(join(h.home, 'config.toml'), 'utf8')).toContain('trust_level = "trusted"');
    } finally {
      c.close();
    }
  });

  it('names the folder and its git root in the trust entry', () => {
    const at = (p: string) => p.replace(/\\/g, '/');
    const roots = trustRoots('/work/repo/pkg', (p) => at(p).endsWith('/work/repo/.git'));
    expect(roots.map(at).map((r) => r.replace(/^[A-Za-z]:/, ''))).toEqual(['/work/repo/pkg', '/work/repo']);
  });
});

describe('asks the old adapter got wrong', () => {
  it('a network ask is "Reach <host>", gated as a web request, never an empty command', async () => {
    h.scenario('network');
    const sent = await h.send('Fetch it', 'key-d0000010');
    const done = h.execute(sent.run_id);
    const a = await h.answer('approved');
    expect(a.tool).toBe('WebFetch');
    expect(a.action).not.toBe('shell.exec');
    expect(JSON.stringify(a.args)).toContain('api.example.com');
    expect(await done).toEqual({ kind: 'done' });
    expect(await h.textOf(sent.assistant_message_id)).toBe('net:accept');
    const asked = (await h.evs(sent.run_id)).find((e) => e.type === 'approval.required');
    expect(JSON.stringify(asked)).not.toContain('Run a command');
    expect(networkAsk({ host: 'a.b', protocol: 'http' })).toEqual({
      title: 'Reach a.b',
      url: 'http://a.b',
      host: 'a.b',
    });
  });

  it('an MCP tool’s approval goes to the gate as that tool on its arguments; a real form is declined', async () => {
    h.scenario('mcp');
    const sent = await h.send('Search the docs', 'key-d0000011');
    const done = h.execute(sent.run_id);
    const a = await h.answer('approved');
    expect(a.tool).toBe('mcp__docs__search');
    expect(a.action).toMatch(/^mcp\.docs\./);
    expect(a.args).toEqual({ q: 'dates' });
    expect(await done).toEqual({ kind: 'done' });
    expect(await h.textOf(sent.assistant_message_id)).toBe('mcp:accept form:decline');
  });

  it('an MCP approval the person declines is declined to Codex', async () => {
    h.scenario('mcp');
    const sent = await h.send('Search the docs', 'key-d0000012');
    const done = h.execute(sent.run_id);
    await h.answer('denied');
    await done;
    expect(await h.textOf(sent.assistant_message_id)).toBe('mcp:decline form:decline');
  });

  it('a command Codex parsed into reads inside the folder settles by rule: nobody is asked', async () => {
    const inside = join(h.dir, 'notes.txt');
    await writeFile(inside, 'ours\n');
    h.scenario('reads', inside);
    const sent = await h.send('Read it', 'key-d0000013');
    expect(await h.execute(sent.run_id)).toEqual({ kind: 'done' });
    expect(await h.textOf(sent.assistant_message_id)).toBe('reads:accept');
    expect(await h.perms.pendingApprovals()).toHaveLength(0);
    const msg = await h.threads.getMessage(sent.assistant_message_id);
    const decisions = (msg?.provenance?.engine as { decisions?: Record<string, unknown> })?.decisions;
    expect(decisions).toMatchObject({ asks: 1, model: 0, person: 0, without_model: 1 });
  });

  it('turns parsed actions into reads only when every part reads', () => {
    expect(
      readsOfActions([{ type: 'read', command: 'cat a', name: 'a', path: 'a' }], '/w', 'cat a'),
    ).toHaveLength(1);
    expect(readsOfActions([{ type: 'unknown', command: 'rm a' }], '/w', 'rm a')).toBeNull();
    expect(readsOfActions([], '/w', 'x')).toBeNull();
  });
});

describe('what Codex does by itself', () => {
  it('its own reviewer’s approval is said, and what it let through is checked as run unasked', async () => {
    const outside = join(h.dir, '..', 'not-ours.txt');
    h.scenario('review', outside);
    const sent = await h.send('Look', 'key-d0000020');
    expect(await h.execute(sent.run_id)).toEqual({ kind: 'cancelled' });
    const all = await h.evs(sent.run_id);
    expect(all.some((e) => e.type === 'activity' && /own reviewer/.test(e.detail ?? ''))).toBe(true);
    expect(all.some((e) => e.type === 'warning' && e.code === 'engine.ran_unasked')).toBe(true);
    expect(await h.perms.pendingApprovals()).toHaveLength(0);
  });

  it('a command its sandbox blocks is rerun by Codex without asking again: one ask, decided as unsandboxed', async () => {
    h.scenario('sandbox');
    const sent = await h.send('Commit it', 'key-d0000021');
    const done = h.execute(sent.run_id);
    const a = await h.answer('approved');
    expect(a).toMatchObject({ tool: 'Bash', action: 'shell.exec' });
    expect(a.args).toMatchObject({ command: 'git commit -m "Fix the date"' });
    expect(await done).toEqual({ kind: 'done' });
    expect(await h.textOf(sent.assistant_message_id)).toBe('committed');
    const all = await h.evs(sent.run_id);
    expect(all.filter((e) => e.type === 'approval.required')).toHaveLength(1);
    expect(all.some((e) => e.type === 'warning' && e.code === 'engine.ran_unasked')).toBe(false);
  });

  it('an ask Codex settles itself (serverRequest/resolved) withdraws its approval', async () => {
    h.scenario('resolved');
    const sent = await h.send('Build', 'key-d0000022');
    const done = h.execute(sent.run_id);
    await until(async () => (await h.perms.pendingApprovals()).length === 1);
    await until(async () => (await h.perms.pendingApprovals()).length === 0);
    expect(await done).toEqual({ kind: 'cancelled' });
    expect((await h.evs(sent.run_id)).some((e) => e.type === 'approval.resolved')).toBe(true);
  });

  it('says when Codex is retrying instead of going quiet', async () => {
    h.scenario('retry');
    const sent = await h.send('Go', 'key-d0000023');
    expect(await h.execute(sent.run_id)).toEqual({ kind: 'done' });
    const all = await h.evs(sent.run_id);
    expect(all.some((e) => e.type === 'activity' && /Codex is retrying/.test(e.detail ?? ''))).toBe(true);
    expect(await h.textOf(sent.assistant_message_id)).toBe('Back again');
  });
});

describe('who pays, and the models it lists', () => {
  it('a Codex signed in with an API key bills that key, with Codex’s own cost figure', async () => {
    h.scenario('apikey');
    const sent = await h.send('hi', 'key-d0000030');
    expect(await h.execute(sent.run_id)).toEqual({ kind: 'done' });
    const usage = (await h.threads.getMessage(sent.assistant_message_id))?.usage;
    expect(usage?.billing).toMatchObject({ kind: 'key', payer: 'openai' });
    expect(usage?.cost_usd).toBeCloseTo(0.0042, 6);
    expect(usage?.estimated).toBe(true);
    expect(billingOfAccount('chatgpt')).toEqual({ kind: 'plan', payer: 'openai' });
  });

  it('a ChatGPT sign-in bills the plan, never as money', async () => {
    const sent = await h.send('hi', 'key-d0000031');
    await h.execute(sent.run_id);
    const usage = (await h.threads.getMessage(sent.assistant_message_id))?.usage;
    expect(usage?.billing).toMatchObject({ kind: 'plan', payer: 'openai' });
    expect(usage?.cost_usd).toBe(0);
  });

  it('lists Codex’s own models on its card, each billed to the plan, hidden ones left out', async () => {
    await h.execute((await h.send('hi', 'key-d0000032')).run_id);
    await until(async () => ((await card())?.models ?? []).length > 0);
    const models = (await card())?.models ?? [];
    expect(models.map((m) => m.id)).toEqual(['acp/codex:gpt-5.5-codex', 'acp/codex:gpt-5.5-mini']);
    expect(models[0]).toMatchObject({ name: 'GPT-5.5 Codex', default: true, billing: { kind: 'plan' } });
    // Kept apart from the same model on an API key: an engine model id, never openai/…
    expect(models.every((m) => m.id.startsWith('acp/codex:'))).toBe(true);
  });

  it('the same models bill the key when Codex is signed in with one', async () => {
    h.scenario('apikey');
    await h.execute((await h.send('hi', 'key-d0000033')).run_id);
    await until(async () => ((await card())?.models ?? []).length > 0);
    expect((await card())?.models?.every((m) => m.billing.kind === 'key')).toBe(true);
  });
});

describe('what decides beside the gate, on the card', () => {
  it('lists its hooks and rule files by name only, says where it keeps its threads, and that Ancile decides', async () => {
    await mkdir(join(h.home, 'rules'), { recursive: true });
    await writeFile(
      join(h.home, 'rules', 'default.rules'),
      'prefix_rule(pattern=["git"], decision="allow")\n',
    );
    await writeFile(join(h.home, 'rules', 'notes.txt'), 'not a rule\n');
    await h.execute((await h.send('hi', 'key-d0000040')).run_id);
    await until(async () => !!(await card())?.guards?.stored_in);
    const g = (await card())?.guards;
    expect(g).toMatchObject({
      decides: 'ancile',
      rules: ['default.rules'],
      hooks: ['preToolUse (user)'],
    });
    expect(g?.stored_in).toContain(h.home);
    // Names only: never a rule's contents or a hook's command.
    const json = JSON.stringify(await card());
    expect(json).not.toContain('prefix_rule');
    expect(json).not.toContain('SECRET');
  });

  it('on Windows without Codex’s sandbox set up, the card says there is none', async () => {
    h.scenario('windows');
    await h.execute((await h.send('hi', 'key-d0000041')).run_id);
    await until(async () => !!(await card())?.guards?.sandbox);
    expect((await card())?.guards?.sandbox).toMatch(/No sandbox on Windows/);
  });
});

describe('the codex-acp bridge', () => {
  const FAKE_AGENT = FAKE_CODEX.replace(/native[\\/]fake-codex\.mjs$/, 'acp/fake-agent.mjs');

  it('runs Codex only when its app-server will not start, and the card says so', async () => {
    await h.close();
    h = await codexHarness({
      overrides: { 'codex-acp': { path: FAKE_AGENT, cmd: process.execPath, prefix: [FAKE_AGENT, 'chat'] } },
    });
    h.scenario('noserver');
    const sent = await h.send('hi', 'key-d0000050');
    expect(await h.execute(sent.run_id)).toEqual({ kind: 'done' });
    // The fake ACP agent answered, as the bridge.
    expect(await h.textOf(sent.assistant_message_id)).toMatch(/^Hello world/);
    expect((await card())?.fallback).toMatch(/codex-acp bridge/);
  });

  it('is not used while the app-server starts', async () => {
    await h.close();
    h = await codexHarness({
      overrides: { 'codex-acp': { path: FAKE_AGENT, cmd: process.execPath, prefix: [FAKE_AGENT, 'chat'] } },
    });
    const sent = await h.send('hi', 'key-d0000051');
    await h.execute(sent.run_id);
    expect(await h.textOf(sent.assistant_message_id)).toBe('Hello world (2)');
    expect((await card())?.fallback ?? null).toBeNull();
  });

  it('a Codex that will not start, with no bridge here, fails as before', async () => {
    h.scenario('noserver');
    const sent = await h.send('hi', 'key-d0000052');
    expect(await h.execute(sent.run_id)).toMatchObject({ kind: 'failed', error: { code: 'engine.crashed' } });
  });
});

describe('Codex signs in itself', () => {
  it('Sign in opens Codex’s own page; when Codex says it finished, the card is signed in', async () => {
    h.scenario('signedout');
    const r = await signIn(h.registry, 'codex', { cwd: h.dir });
    expect(r).toMatchObject({
      status: 'browser',
      url: expect.stringMatching(/^https:\/\/auth\.openai\.com\//),
    });
    expect(r.command).toBeNull();
    await until(async () => (await card())?.sign_in === 'signed_in');
  });

  it('a device sign-in gives the page and the one-time code', async () => {
    h.scenario('signedout');
    const r = await signIn(h.registry, 'codex', { cwd: h.dir, device: true });
    expect(r).toMatchObject({ status: 'device_code', code: 'ABCD-1234' });
  });
});
