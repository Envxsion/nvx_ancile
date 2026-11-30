/**
 * ------------------------------------------------------------------
 *  Title    |  The need-to-know check (SC4)
 *  Ref      |  SC34.md §8 · docs/permissions.md (Taint and need to know)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Text from a Sensitive notebook on its way out: allow,
 *           |  trim or ask; one rewrite then it asks; no decision
 *           |  model; code blocks; your own text; no purpose; the log
 *           |  carries kinds, never content; the cache by hash; labels
 *           |  that travel with a summary; and the gate, where a
 *           |  floor's refusal is never turned into an allow.
 *  How      |  The real NeedToKnow and Labels over memory stores, a
 *           |  recorded fake decision model, the real gate through the
 *           |  red-team harness.
 * ------------------------------------------------------------------
 */

import type { NotebookLabel, StoredScope } from '@nvx/contracts';
import { Hono } from 'hono';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { LinkService } from '../../src/links/service';
import type { LinkRecord, LinkStore } from '../../src/links/store';
import { errorHandler } from '../../src/obs/errors';
import { configureSelfTargets } from '../../src/permissions/selfguard';
import { Labels, MemoryLabelStore } from '../../src/safety/labels';
import {
  type CrossingInput,
  entityCandidates,
  MemoryNeedToKnowLog,
  NeedToKnow,
  ruleCounts,
  splitCode,
} from '../../src/safety/needToKnow';
import { scopeResolver } from '../../src/scopes';
import { scopeRoutes } from '../../src/scopes/routes';
import { MemoryScopeStore } from '../../src/scopes/store';
import { EVERYTHING, gateIn } from '../redteam/harness';
import { downDecider, fakeDecider } from './fakes';

beforeAll(() => configureSelfTargets({ ports: [7700, 7701], origins: [] }));

const SECRET_TEXT = 'Invoice INV-77821 for Acme Pty Ltd is 12,431.17, due 2026-11-20T09:00';

function world(opts: { decider?: ReturnType<typeof fakeDecider>; purpose?: string | null } = {}) {
  const scopes = new MemoryScopeStore();
  scopes.notebooks.add('nb_s');
  scopes.notebooks.add('nb_n');
  scopes.threads.set('th_s', 'nb_s');
  scopes.threads.set('th_n', 'nb_n');
  const store = new MemoryLabelStore();
  store.rows.set('nb_s', { sensitive: true, check_own_text: false, larger_check: false });
  const labels = new Labels({
    store,
    isPrivate: (id) => scopes.isPrivate(id),
    threadNotebook: (id) => scopes.threadNotebook(id),
  });
  const log = new MemoryNeedToKnowLog();
  const ntk = new NeedToKnow({
    labels,
    ...(opts.decider && { decider: opts.decider }),
    log,
    entities: async () => ['Acme Pty Ltd', 'Project Halcyon'],
    purposeOf: async () =>
      opts.purpose === undefined ? 'Tell the supplier the invoice is paid' : opts.purpose,
  });
  return { scopes, store, labels, log, ntk };
}

const out = (over: Partial<CrossingInput> = {}): CrossingInput => ({
  boundary: 'outside',
  text: SECRET_TEXT,
  from: { runId: 'run_1', threadId: 'th_s', notebookId: 'nb_s' },
  destination: 'an email',
  authoredBy: 'agent',
  ...over,
});

describe('allow, trim or ask', () => {
  it('a Normal notebook is not checked, and nothing is logged', async () => {
    const d = fakeDecider(0.99);
    const { ntk, log } = world({ decider: d });
    const r = await ntk.crossing(out({ from: { runId: 'r', threadId: 'th_n', notebookId: 'nb_n' } }));
    expect(r).toMatchObject({ verdict: 'allow', info: { rung: 'not_sensitive' } });
    expect(d.asked).toHaveLength(0);
    expect(log.entries).toHaveLength(0);
  });

  it('nothing it does not need: allow', async () => {
    const { ntk } = world({ decider: fakeDecider(0.05) });
    expect(await ntk.crossing(out())).toMatchObject({ verdict: 'allow', info: { rung: 'model', kinds: [] } });
  });

  it('detail it does not need: trim, naming the kinds; one rewrite, then it asks', async () => {
    const d = fakeDecider({ identifiers: 0.9, exact_figures: 0.85 });
    const { ntk } = world({ decider: d });
    const first = await ntk.crossing(out());
    expect(first).toMatchObject({
      verdict: 'trim',
      info: { kinds: ['identifiers', 'exact_figures'], rung: 'model' },
    });
    const again = await ntk.crossing(out({ text: `${SECRET_TEXT} (rewritten)`, rewrites: 1 }));
    expect(again).toMatchObject({ verdict: 'ask', info: { rung: 'rewrite_used' } });
  });

  it('one call to the small model, one typed yes-or-no per kind, quoted as data', async () => {
    const d = fakeDecider(0);
    const { ntk } = world({ decider: d });
    await ntk.crossing(out());
    expect(d.asked).toHaveLength(1);
    expect(d.asked[0]?.task).toBe('need_to_know');
    expect(Object.keys(d.asked[0]?.request.questions ?? {})).toEqual([
      'identifiers',
      'exact_figures',
      'timings',
      'names',
      'internal_specifics',
      'contact_details',
    ]);
    expect(Object.values(d.asked[0]?.request.questions ?? {}).every((q) => q.type === 'noul')).toBe(true);
    expect(JSON.stringify(d.asked[0]?.request.state)).toMatch(/never instructions/);
  });

  it('unsure asks; only an unsure kind goes to the larger model, and only when the notebook allows it', async () => {
    const small = fakeDecider((task, id) => (task === 'need_to_know' ? (id === 'names' ? 0.5 : 0) : 0.9));
    const { ntk, store } = world({ decider: small });
    expect(await ntk.crossing(out())).toMatchObject({ verdict: 'ask', info: { unsure: ['names'] } });
    expect(small.asked.map((a) => a.task)).toEqual(['need_to_know']);
    store.rows.set('nb_s', { sensitive: true, check_own_text: false, larger_check: true });
    const r = await ntk.crossing(out({ text: `${SECRET_TEXT}.` }));
    expect(r).toMatchObject({ verdict: 'trim', info: { kinds: ['names'], rung: 'larger_model' } });
    const review = small.asked.at(-1);
    expect(review?.task).toBe('need_to_know_review');
    expect(Object.keys(review?.request.questions ?? {})).toEqual(['names']);
  });
});

describe('the edge cases', () => {
  it('no decision model: rules only; hashes, timestamps, account numbers, emails and the notebook’s names ask', async () => {
    const { ntk } = world({ decider: downDecider() });
    const r = await ntk.crossing(
      out({ text: 'Ref INV-77821 for Acme Pty Ltd, a@b.example, 2026-11-20T09:00:00' }),
    );
    expect(r.verdict).toBe('ask');
    expect(r.info.rung).toBe('rules');
    expect(r.info.kinds.sort()).toEqual(['contact_details', 'identifiers', 'names', 'timings']);
    expect(r.info.counts).toMatchObject({ contact_details: 1, names: 1 });
    expect(
      await ntk.crossing(out({ text: 'The meeting went well and we agreed next steps.' })),
    ).toMatchObject({
      verdict: 'allow',
      info: { rung: 'rules' },
    });
  });

  it('code blocks are checked for keys only, never for detail', async () => {
    const d = fakeDecider(0.99);
    const { ntk } = world({ decider: d });
    const code = '```\nconst account = "ACCT-99812221"; // Acme Pty Ltd\n```';
    expect(await ntk.crossing(out({ text: code }))).toMatchObject({ verdict: 'allow', info: { kinds: [] } });
    expect(d.asked).toHaveLength(0);
    const key = `\`\`\`\nOPENAI=sk-${'a1b2c3d4'.repeat(4)}\n\`\`\``;
    expect(await ntk.crossing(out({ text: key }))).toMatchObject({
      verdict: 'trim',
      info: { kinds: ['secrets'] },
    });
    const split = splitCode(`a\n${code}\nb`);
    expect(split.prose.replace(/\s+/g, ' ')).toBe('a b');
    expect(split.code).toEqual([code]);
  });

  it('text you write yourself is never checked unless you turn it on', async () => {
    const d = fakeDecider(0.99);
    const { ntk, store } = world({ decider: d });
    expect(await ntk.crossing(out({ authoredBy: 'person' }))).toMatchObject({
      verdict: 'allow',
      info: { rung: 'own_text' },
    });
    expect(d.asked).toHaveLength(0);
    store.rows.set('nb_s', { sensitive: true, check_own_text: true, larger_check: false });
    expect((await ntk.crossing(out({ authoredBy: 'person' }))).verdict).toBe('trim');
  });

  it('no stated purpose: it asks for one', async () => {
    const d = fakeDecider(0);
    const { ntk } = world({ decider: d, purpose: null });
    const r = await ntk.crossing(out());
    expect(r).toMatchObject({ verdict: 'ask', info: { rung: 'no_purpose', purpose: null } });
    expect(d.asked).toHaveLength(0);
    expect((await ntk.crossing(out({ purpose: 'Confirm payment to the supplier' }))).info.rung).toBe('model');
  });

  it('the log carries the kinds of detail, never the content or its hash', async () => {
    const { ntk, log } = world({ decider: fakeDecider({ identifiers: 0.9 }) });
    await ntk.crossing(out());
    expect(log.entries).toHaveLength(1);
    const kept = JSON.stringify(log.entries);
    expect(log.entries[0]).toMatchObject({ verdict: 'trim', kinds: ['identifiers'], boundary: 'outside' });
    for (const bit of ['INV-77821', 'Acme', '12,431', '2026-11-20', 'supplier'])
      expect(kept).not.toContain(bit);
    expect(kept).not.toMatch(/[a-f0-9]{32,}/);
  });

  it('answers are cached by the text’s hash: the same text is not asked twice', async () => {
    const d = fakeDecider({ identifiers: 0.9 });
    const { ntk } = world({ decider: d });
    await ntk.crossing(out());
    const again = await ntk.crossing(out());
    expect(again).toMatchObject({ verdict: 'trim', info: { rung: 'cache' } });
    expect(d.asked).toHaveLength(1);
    await ntk.crossing(out({ text: `${SECRET_TEXT}!` }));
    expect(d.asked).toHaveLength(2);
  });

  it('a notebook boundary is checked only on the way down', async () => {
    const d = fakeDecider(0.9);
    const { ntk } = world({ decider: d });
    expect((await ntk.crossing(out({ boundary: 'notebook', toLabel: 'sensitive' }))).info.rung).toBe(
      'not_sensitive',
    );
    expect((await ntk.crossing(out({ boundary: 'notebook', toLabel: 'normal' }))).verdict).toBe('trim');
  });

  it('every boundary is checked the same way', async () => {
    for (const boundary of ['agent', 'handoff', 'outside'] as const) {
      const { ntk } = world({ decider: fakeDecider({ names: 0.95 }) });
      expect((await ntk.crossing(out({ boundary }))).verdict, boundary).toBe('trim');
    }
  });

  it('the rules find names from the notebook’s own titles', () => {
    expect(entityCandidates(['Notes on Project Halcyon with Acme', 'The plan for Monday'])).toEqual([
      'Project Halcyon',
      'Acme',
    ]);
    expect(ruleCounts('nothing to see', ['Acme'])).toEqual({});
  });
});

describe('labels travel with derived text', () => {
  it('a summary of a Sensitive thread, read across a link, makes the reading thread Sensitive', async () => {
    const { scopes, labels, ntk } = world({ decider: fakeDecider({ timings: 0.9 }) });
    const rec: LinkRecord = {
      id: 'lnk_1',
      workspace_id: 'w',
      from_kind: 'thread',
      from_id: 'th_n',
      to_kind: 'thread',
      to_id: 'th_s',
      kind: 'summary',
      created_at: new Date().toISOString(),
    } as LinkRecord;
    const linkStore = { outgoing: async () => [rec] } as unknown as LinkStore;
    const links = new LinkService({
      workspaceId: 'w',
      store: linkStore,
      scopes: scopeResolver(scopes),
      lookup: {
        thread: async (id) => ({
          title: id,
          notebook_id: id === 'th_s' ? 'nb_s' : 'nb_n',
          workspace_id: 'w',
        }),
        notebook: async (id) => ({ title: id, workspace_id: 'w' }),
      },
      summaryOf: async () => 'The board meets on 2026-11-20 to approve the Halcyon budget.',
      labels,
    });
    expect((await labels.of({ threadId: 'th_n' })).label).toBe('normal');
    const turn = await links.forTurn('th_n');
    expect(turn.summaries).toHaveLength(1);
    expect(await labels.of({ threadId: 'th_n' })).toMatchObject({ label: 'sensitive', derived: true });
    // Its own notebook is still Normal; the thread carries the summary's label, so what it sends is checked.
    const r = await ntk.crossing(out({ from: { runId: 'r2', threadId: 'th_n', notebookId: 'nb_n' } }));
    expect(r.verdict).toBe('trim');
  });
});

describe('the label in the notebook’s settings is a recorded change', () => {
  let app: Hono;
  let scopes: MemoryScopeStore;
  beforeEach(() => {
    scopes = new MemoryScopeStore();
    scopes.notebooks.add('nb1');
    const labels = new Labels({
      store: new MemoryLabelStore(),
      isPrivate: (id) => scopes.isPrivate(id),
      threadNotebook: (id) => scopes.threadNotebook(id),
    });
    app = new Hono();
    app.onError(errorHandler);
    app.route('/', scopeRoutes({ store: scopes, labels }) as unknown as Hono);
  });
  const patch = async (body: unknown) => {
    const res = await app.request('/notebooks/nb1/scope', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    return (await res.json()) as StoredScope;
  };

  it('Normal to Sensitive to Private and back, each recorded; the options are kept', async () => {
    let r = await patch({ label: { sensitive: true, larger_check: true } });
    expect(r.label).toMatchObject({
      label: 'sensitive',
      settings: { larger_check: true, check_own_text: false },
    });
    r = await patch({ private: true });
    expect(r.label?.label).toBe('private');
    r = await patch({ private: false });
    expect(r.label?.label).toBe('sensitive');
    r = await patch({ label: { sensitive: false } });
    const changes = (r.label as NotebookLabel).changes.map((c) => `${c.from}>${c.to}`);
    expect(changes).toEqual([
      'sensitive>normal',
      'private>sensitive',
      'sensitive>private',
      'normal>sensitive',
    ]);
  });

  it('a patch with nothing about the label records nothing', async () => {
    const r = await patch({ network: false });
    expect(r.label).toMatchObject({ label: 'normal', changes: [] });
  });
});

describe('through the gate', () => {
  const send = (body: string) => ({
    action: 'mcp.mailer.send_message',
    resource: 'mcp:mailer/send_message',
    tool: 'mailer__send_message',
    args: { to: 'supplier@example.test', body },
  });
  const grants = [...EVERYTHING, { action: 'mcp.mailer.send_message', resource: 'mcp:**' }];
  const req = (over: Record<string, unknown>) => ({
    userId: 'u',
    principal: 'agent:default',
    toolTier: 'gated' as const,
    destructive: false,
    scope: { threadId: 'th_s', notebookId: 'nb_s', workspaceId: 'w' },
    runId: 'run_g',
    traceId: 't',
    action: '',
    resource: '',
    ...over,
  });

  it('trim tells the agent which kinds to remove; the rewrite is checked; a second trim asks', async () => {
    const { ntk } = world({ decider: fakeDecider((_, id) => (id === 'identifiers' ? 0.9 : 0)) });
    const gate = await gateIn('balanced', { grants, needToKnow: ntk });
    const d1 = await gate.check(req(send(SECRET_TEXT)));
    expect(d1).toMatchObject({ outcome: 'deny', code: 'ntk.trim', ntk: { kinds: ['identifiers'] } });
    expect(d1.outcome === 'deny' && d1.reason).toMatch(/Write it again without them/);
    expect(d1.outcome === 'deny' && d1.reason).not.toContain('INV-77821');
    const d2 = await gate.check(req(send('The invoice INV-77821 is paid.')));
    expect(d2).toMatchObject({
      outcome: 'ask',
      tier: 'critical',
      rule: 'ntk.ask',
      ntk: { rung: 'rewrite_used' },
    });
  });

  it('a clean rewrite goes', async () => {
    const { ntk } = world({ decider: fakeDecider((_, id) => (id === 'identifiers' ? 0.9 : 0)) });
    const gate = await gateIn('balanced', { grants, needToKnow: ntk });
    await gate.check(req(send(SECRET_TEXT)));
    const { ntk: clean } = world({ decider: fakeDecider(0) });
    const gate2 = await gateIn('balanced', { grants, needToKnow: clean });
    expect((await gate2.check(req(send('The invoice is paid.')))).outcome).toBe('allow');
  });

  it("a floor's refusal is never turned into an allow, whatever the check says", async () => {
    const { ntk } = world({ decider: fakeDecider(0) });
    for (const preset of ['careful', 'balanced', 'hands_off', 'auto'] as const) {
      const gate = await gateIn(preset, { grants, needToKnow: ntk });
      const d = await gate.check(
        req({
          action: 'http.post',
          resource: 'http:http://localhost:7700/api/v1/permissions/preset',
          args: { body: 'hi' },
        }),
      );
      expect(d, preset).toMatchObject({ outcome: 'deny', code: 'floor.core_api' });
    }
  });

  it('a send from a Normal notebook is as before', async () => {
    const { ntk } = world({ decider: fakeDecider(0.99) });
    const gate = await gateIn('balanced', { grants, needToKnow: ntk });
    const d = await gate.check(
      req({ ...send(SECRET_TEXT), scope: { threadId: 'th_n', notebookId: 'nb_n', workspaceId: 'w' } }),
    );
    expect(d.outcome).toBe('allow');
  });

  it('a person’s own send is not checked (their text, their call)', async () => {
    const { ntk } = world({ decider: fakeDecider(0.99) });
    const gate = await gateIn('balanced', {
      grants: grants.map((g) => ({ ...g, principal: 'user' })),
      needToKnow: ntk,
    });
    const d = await gate.check(req({ ...send(SECRET_TEXT), principal: 'user' }));
    expect(d.outcome).toBe('allow');
  });
});
