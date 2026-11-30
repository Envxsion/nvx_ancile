// biome-ignore-all lint/suspicious/noExplicitAny: card bodies are read as plain JSON
/**
 * ------------------------------------------------------------------
 *  Title    |  DI3f: the memory card, through the real tool, gate and memory module
 *  Ref      |  roadmap DI1, GU1, M2 · services/core/src/surfaces/lasting
 *  ID       |  core/test
 * ------------------------------------------------------------------
 *  Purpose  |  A model offers one line to remember; Core checks it with
 *           |  no model call and keeps it as a card; nothing is in
 *           |  memory until the person presses Keep. Keep goes through
 *           |  the memory module (a proposal, the person's decision and
 *           |  a git commit), an edit made first is what is kept, a
 *           |  line that disagrees with one kept is shown beside it and
 *           |  asks which stays, an outside offer carries the mark, a
 *           |  private notebook's memory stays in it, and Undo reverts
 *           |  the commit.
 * ------------------------------------------------------------------
 */

import type {
  MemoryCommit,
  MemoryFileContent,
  MemoryProposal,
  MemoryProposalList,
  Message,
  Part,
} from '@nvx/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TaintLedger } from '../../src/permissions/taint';
import { SurfaceService } from '../../src/surfaces/ask';
import { lastingHub } from '../../src/surfaces/lasting/ports';
import { lastingRoutes } from '../../src/surfaces/lasting/routes';
import { MemoryEffectStore } from '../../src/surfaces/lasting/store';
import { MemorySurfaceStore } from '../../src/surfaces/store';
import { surfaceTool } from '../../src/surfaces/tool';
import { gateIn, type Preset } from '../redteam/harness';
import { type Harness, harness, SCRIPT, WORKSPACE_ID } from '../support/harness';
import { normalising } from './lasting-support';

vi.setConfig({ testTimeout: 30_000 });

let h: Harness;
afterEach(async () => h?.close());

const LINE = 'Uses pnpm, not npm';
const MEMORY = { kind: 'memory', spec: { line: LINE, scope: 'everywhere', why: 'You said so.' } };
const call = (c: unknown) => `/tool surface_emit ${JSON.stringify(c)}`;

async function setup(o: { tainted?: boolean; priv?: boolean; preset?: Preset } = {}) {
  const store = new MemorySurfaceStore();
  const effects = new MemoryEffectStore();
  const taint = new TaintLedger();
  // A run that read a web page: its own taint rides in the press's request, as for the run's own tool call.
  if (o.tainted) await taint.note({ runId: 'run_1', threadId: 'thr_1' }, 'web', 'web.fetch');
  const gate = await gateIn(o.preset ?? 'balanced', { taint });
  const seen: Parameters<typeof gate.check>[0][] = [];
  const svc = new SurfaceService({
    store,
    workspaceId: WORKSPACE_ID,
    keepsLocal: async () => !!o.priv,
    tier: async () => 'balanced',
    tainted: async () => !!o.tainted,
    openApproval: async () => false,
    resume: async () => true,
    principal: { userId: 'u', principal: 'person:owner' },
    gate: {
      check: async (r) => {
        seen.push(r);
        return gate.check(r);
      },
    },
  });
  const routes = lastingRoutes({
    surfaces: svc,
    effects,
    hub: lastingHub,
    notebook: async (id) => ({ id, slug: 'pumps', title: 'Pumps' }),
  });
  h = await harness({
    memory: true,
    ops: true,
    extraTools: [normalising(surfaceTool(svc))],
    extraRoutes: [routes],
  });
  const make = async (
    c: { kind: string; spec: Record<string, unknown> } = MEMORY,
    nb: string | null = 'nb_1',
  ) =>
    svc.store(
      { kind: c.kind, spec: c.spec } as never,
      { threadId: 'thr_1', notebookId: nb },
      { runId: 'run_1', callId: `c_${Math.random()}` },
      null,
    );
  return { store, effects, svc, seen, make };
}

const results = async (messageId: string) =>
  ((await h.repo.getMessage(messageId)) as Message).parts.filter(
    (p): p is Extract<Part, { type: 'tool_result' }> => p.type === 'tool_result',
  );
const file = async (path: string) => (await h.call<MemoryFileContent>('GET', `/memory/files/${path}`)).body;
const text = async (path: string) => (await file(path).catch(() => ({ content: '' }))).content ?? '';
const proposals = async () =>
  (await h.call<MemoryProposalList>('GET', '/memory/proposals?status=proposed,applied,rejected,auto_applied'))
    .body.items;
const log = async () => (await h.memory?.log(20)) as MemoryCommit[];
const card = async (id: string) => (await h.call<any>('GET', `/surfaces/${id}/lasting`)).body;
const keep = (id: string, body?: unknown) => h.call<any>('POST', `/surfaces/${id}/memory/keep`, body);

describe('a model offers a line to remember', () => {
  it('through a real turn: checked, kept as a card, and nothing is written to memory', async () => {
    const { store, effects } = await setup();
    const before = (await log()).length;
    const asked = vi.spyOn(h.memory as NonNullable<typeof h.memory>, 'consider');
    const t = await h.newThread();
    const sent = await h.send(t, call(MEMORY));
    await h.settle(sent.run_id);
    await h.memory?.settled();
    const [r] = await results(sent.assistant_message_id);
    const out = r?.result as { ok: boolean; surface_id: string; what_to_do: string };
    expect(out.ok).toBe(true);
    expect(out.what_to_do).toContain('nothing is kept until the person presses Keep');
    expect((await store.get(out.surface_id, WORKSPACE_ID))?.kind).toBe('memory');
    expect(effects.rows.size).toBe(0);
    expect(await text('USER.md')).not.toContain('pnpm');
    expect((await log()).length).toBe(before);
    expect(await proposals()).toHaveLength(0);
    // The model's call never reached the memory module: only a press does.
    expect(asked).not.toHaveBeenCalled();
  });

  it("draws a model's first try in its own names, in this notebook unless it said otherwise", async () => {
    const { store } = await setup();
    const t = await h.newThread();
    const first = {
      kind: 'memory',
      spec: { memory: 'Remember that I use pnpm, not npm', category: 'preference' },
    };
    const sent = await h.send(t, call(first));
    await h.settle(sent.run_id);
    const [r] = await results(sent.assistant_message_id);
    const out = r?.result as { ok: boolean; surface_id: string };
    expect(out.ok).toBe(true);
    expect((await store.get(out.surface_id, WORKSPACE_ID))?.spec).toEqual({
      line: 'I use pnpm, not npm',
      scope: 'notebook',
    });
    expect(await text('USER.md')).not.toContain('pnpm');
  });

  it('refuses a secret, with the sentence that says what to do, and keeps nothing', async () => {
    const { store } = await setup();
    const t = await h.newThread();
    const sent = await h.send(
      t,
      call({ kind: 'memory', spec: { line: 'My password is hunter2', scope: 'everywhere' } }),
    );
    await h.settle(sent.run_id);
    const [r] = await results(sent.assistant_message_id);
    const out = r?.result as { ok: boolean; problems: { code: string }[] };
    expect(out.ok).toBe(false);
    expect(out.problems.map((p) => p.code)).toEqual(['memory_secret']);
    expect(store.rows.size).toBe(0);
  });
});

describe('Keep', () => {
  it('writes through the memory module: a proposal, the decision, a git commit, and an Undo', async () => {
    const { make, seen } = await setup();
    const s = await make();
    expect((await card(s.id)).state).toBe('ready');
    const before = (await log()).length;
    const r = await keep(s.id);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body).toMatchObject({
      kind: 'memory',
      state: 'done',
      line: `${LINE}.`,
      target: 'every notebook',
      scope: 'everywhere',
    });
    expect(r.body.kept.path).toBe('USER.md');
    expect(r.body.kept.commit).toMatch(/^[0-9a-f]{7,40}$/);
    // The line is in the person's own file, in a commit that carries the proposal that made it.
    expect(await text('USER.md')).toContain('Uses pnpm, not npm.');
    const commits = await log();
    expect(commits.length).toBe(before + 1);
    expect(commits[0]?.sha.startsWith(r.body.kept.commit.slice(0, 7))).toBe(true);
    const [p] = await proposals();
    expect(p).toMatchObject({ status: 'applied', provenance: 'run_outcome', commit_sha: r.body.kept.commit });
    // The gate saw the real arguments of this press.
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({
      action: 'surface.press.write',
      resource: 'surface:thread/thr_1/memory.keep',
      runId: 'run_1',
      args: { path: 'USER.md' },
    });
    // Reloaded, still kept; a second press writes nothing more.
    expect((await card(s.id)).state).toBe('done');
    const again = await keep(s.id);
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe('surface.already_made');
    expect((await log()).length).toBe(before + 1);
  });

  for (const preset of ['careful', 'balanced', 'hands_off', 'auto'] as const)
    it(`goes through in ${preset}: the real gate only asks, and the press is the person's yes`, async () => {
      const { make } = await setup({ preset });
      const s = await make();
      const r = await keep(s.id);
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      expect(r.body.state).toBe('done');
    });

  for (const preset of ['careful', 'balanced', 'hands_off', 'auto'] as const)
    it(`goes through in ${preset} after the run read a web page: proposed as outside content, kept by the press`, async () => {
      const { make } = await setup({ preset, tainted: true });
      const s = await make();
      const r = await keep(s.id);
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      expect(r.body.state).toBe('done');
      expect((await proposals())[0]).toMatchObject({ provenance: 'tool_output', status: 'applied' });
    });

  it('is refused where the gate denies, with its reason, and writes nothing', async () => {
    const { make, svc } = await setup();
    const s = await make();
    const real = svc.deps.gate;
    svc.deps.gate = {
      check: async () => ({
        outcome: 'deny',
        via: 'policy',
        tier: 'gated',
        resource: 'x',
        reason: 'Memory is read only here.',
      }),
    };
    const r = await keep(s.id);
    expect(r.status).toBe(403);
    expect(r.body.error.code).toBe('surface.refused');
    expect(r.body.error.hint).toBe('Memory is read only here.');
    expect(await text('USER.md')).not.toContain('pnpm');
    // the failed press left no claim behind: with the gate back, the same card keeps it
    svc.deps.gate = real;
    expect((await keep(s.id)).body.state).toBe('done');
  });

  it('keeps the line as the person edited it, and only that', async () => {
    const { make } = await setup();
    const s = await make();
    const r = await keep(s.id, { line: 'Prefers pnpm over npm in every repo' });
    expect(r.status).toBe(200);
    const t = await text('USER.md');
    expect(t).toContain('Prefers pnpm over npm in every repo.');
    expect(t).not.toContain('Uses pnpm, not npm');
    expect(r.body.line).toBe('Prefers pnpm over npm in every repo.');
  });

  it('refuses an edit that is a secret or a paragraph, and keeps nothing', async () => {
    const { make } = await setup();
    const s = await make();
    const r = await keep(s.id, { line: 'The api key is on the sticky note' });
    expect(r.status).toBe(400);
    expect(r.body.error.code).toBe('surface.bad_edit');
    expect(await text('USER.md')).not.toContain('sticky');
    expect((await card(s.id)).state).toBe('ready');
  });

  it('only on the press of the paired browser: a script with the key keeps nothing', async () => {
    const { make } = await setup();
    const s = await make();
    const r = await h.callAs(SCRIPT, 'POST', `/surfaces/${s.id}/memory/keep`);
    expect(r.status).toBe(403);
    expect((r.body as { error: { code: string } }).error.code).toBe('auth.browser_session_required');
    for (const p of ['memory/choose', 'memory/undo', 'decline']) {
      expect((await h.callAs(SCRIPT, 'POST', `/surfaces/${s.id}/${p}`)).status, p).toBe(403);
    }
    expect(await text('USER.md')).not.toContain('pnpm');
  });

  it('a notebook line goes to the notebook, not to the person', async () => {
    const { make } = await setup();
    const s = await make({
      kind: 'memory',
      spec: { line: 'Uses the staging cluster for tests', scope: 'notebook' },
    });
    const r = await keep(s.id);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body).toMatchObject({ target: 'Pumps', scope: 'notebook' });
    expect(r.body.kept.path).toBe('PROJECTS/pumps.md');
    expect(await text('PROJECTS/pumps.md')).toContain('Uses the staging cluster for tests.');
    expect(await text('USER.md')).not.toContain('staging cluster');
  });

  it('says so when memory learning is off, writes nothing, and lets the person press again once it is on', async () => {
    const { make } = await setup();
    await h.memory?.setCaptureMode('off');
    const s = await make();
    const r = await keep(s.id);
    expect(r.status).toBe(200);
    expect(r.body.state).toBe('ready');
    expect(r.body.note).toContain('Memory learning is off');
    expect(await text('USER.md')).not.toContain('pnpm');
    await h.memory?.setCaptureMode('auto_confident');
    const again = await keep(s.id);
    expect(again.body.state).toBe('done');
    expect(await text('USER.md')).toContain('pnpm');
  });

  it('says it is already in memory, and writes nothing, when the line is already kept', async () => {
    const { make } = await setup();
    const a = await make();
    await keep(a.id);
    const before = (await log()).length;
    const b = await make();
    const r = await keep(b.id);
    expect(r.body.state).toBe('done');
    expect(r.body.note).toContain('Already in memory');
    expect(r.body.kept.commit).toBeNull();
    expect((await log()).length).toBe(before);
  });
});

describe('a line that disagrees with one already kept', () => {
  it('is shown beside it and asks which stays, and writes nothing until the person chooses', async () => {
    const { make } = await setup();
    const old = await make({ kind: 'memory', spec: { line: 'Uses British spelling', scope: 'everywhere' } });
    await keep(old.id);
    expect(await text('USER.md')).toContain('Uses British spelling.');
    const before = (await log()).length;
    const s = await make({
      kind: 'memory',
      spec: { line: 'Does not use British spelling', scope: 'everywhere' },
    });
    const r = await keep(s.id);
    expect(r.body.state).toBe('conflict');
    expect(r.body.conflict).toEqual({ old: 'Uses British spelling.', new: 'Does not use British spelling.' });
    // Nothing replaced yet: the file and the log are as they were.
    expect(await text('USER.md')).toContain('Uses British spelling.');
    expect(await text('USER.md')).not.toContain('Does not use British spelling');
    expect((await log()).length).toBe(before);
    expect((await card(s.id)).state).toBe('conflict');

    // The person chooses the new line: it replaces the old one in a commit.
    const chose = await h.call<any>('POST', `/surfaces/${s.id}/memory/choose`, { keep: 'new' });
    expect(chose.body.state).toBe('done');
    expect(chose.body.note).toBe('Replaced the line you had.');
    expect(await text('USER.md')).toContain('Does not use British spelling.');
    expect((await log()).length).toBe(before + 1);
  });

  it('keeps the old line when the person says so, and turns the new one down in the memory inbox', async () => {
    const { make } = await setup();
    const old = await make({ kind: 'memory', spec: { line: 'Uses British spelling', scope: 'everywhere' } });
    await keep(old.id);
    const s = await make({
      kind: 'memory',
      spec: { line: 'Does not use British spelling', scope: 'everywhere' },
    });
    await keep(s.id);
    const chose = await h.call<any>('POST', `/surfaces/${s.id}/memory/choose`, { keep: 'old' });
    expect(chose.body.state).toBe('declined');
    expect(chose.body.note).toBe('Kept the line you had.');
    expect(await text('USER.md')).toContain('Uses British spelling.');
    expect((await proposals()).find((p: MemoryProposal) => p.text.startsWith('Does not use'))?.status).toBe(
      'rejected',
    );
    const nothing = await h.call<any>('POST', `/surfaces/${s.id}/memory/choose`, { keep: 'new' });
    expect(nothing.status).toBe(409);
  });
});

describe('outside content and private notebooks', () => {
  it('marks an offer made after outside content, and it can only ever be a proposal until pressed', async () => {
    const { make } = await setup({ tainted: true });
    const s = await make();
    expect((await card(s.id)).outside).toBe(true);
    await keep(s.id);
    const [p] = await proposals();
    // tool_output: the module's own rule that outside content is only ever proposed.
    expect(p).toMatchObject({ provenance: 'tool_output', status: 'applied' });
    expect(p?.rationale).toContain('outside content');
  });

  it("keeps a private notebook's memory in that notebook, whatever scope was asked", async () => {
    const { make } = await setup({ priv: true });
    const s = await make();
    const c = await card(s.id);
    expect(c).toMatchObject({ scope: 'notebook', target: 'Pumps', private: true });
    expect(c.scope_note).toContain('stays in it');
    const r = await keep(s.id);
    expect(r.body.kept.path).toBe('PROJECTS/pumps.md');
    expect(await text('PROJECTS/pumps.md')).toContain('Uses pnpm, not npm.');
    expect(await text('USER.md')).not.toContain('pnpm');
  });

  it("keeps a private thread's line in the thread's own file when it has no notebook", async () => {
    const { make } = await setup({ priv: true });
    const s = await make(MEMORY, null);
    const r = await keep(s.id);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body).toMatchObject({ target: 'this thread only' });
    expect(r.body.kept.path).toBe('THREADS/thr_1.md');
    expect(await text('USER.md')).not.toContain('pnpm');
  });
});

describe('Undo and Not now', () => {
  it('Undo reverts the commit through the module, and the card can keep it again', async () => {
    const { make } = await setup();
    const s = await make();
    await keep(s.id);
    expect(await text('USER.md')).toContain('pnpm');
    const back = await h.call<any>('POST', `/surfaces/${s.id}/memory/undo`);
    expect(back.body.state).toBe('undone');
    expect(await text('USER.md')).not.toContain('pnpm');
    const again = await keep(s.id);
    expect(again.status, JSON.stringify(again.body)).toBe(200);
    expect(await text('USER.md')).toContain('pnpm');
  });

  it('Undo with nothing kept is refused', async () => {
    const { make } = await setup();
    const s = await make();
    const r = await h.call<any>('POST', `/surfaces/${s.id}/memory/undo`);
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe('surface.nothing_to_undo');
  });

  it('Not now keeps nothing and leaves the card there to press later', async () => {
    const { make } = await setup();
    const s = await make();
    const r = await h.call<any>('POST', `/surfaces/${s.id}/decline`);
    expect(r.body.state).toBe('declined');
    expect(await text('USER.md')).not.toContain('pnpm');
    expect(await proposals()).toHaveLength(0);
    expect((await keep(s.id)).body.state).toBe('done');
  });

  it('refuses a card of another kind', async () => {
    const { make } = await setup();
    const sc = await make({
      kind: 'schedule',
      spec: { request: 'Summarise the week', when: 'every Monday at 9 am' },
    });
    const r = await keep(sc.id);
    expect(r.status).toBe(400);
    expect(r.body.error.code).toBe('surface.wrong_kind');
  });
});
