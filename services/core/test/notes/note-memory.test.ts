/**
 * NK2b: "Propose as memory" on a passage of a note goes through the memory module as a proposal, never as a
 * memory; and "Add to a note" appends your own words. Through the real routes, the real notes module over real
 * git, and the real memory service (the in-memory harness).
 */
import type { MemoryProposal, NoteMemoryProposalReply } from '@nvx/contracts';
import { Hono } from 'hono';
import { afterEach, describe, expect, it } from 'vitest';
import { accessFor } from '../../src/http/localAuth';
import type { CaptureCandidate } from '../../src/memory/capture';
import { applyPolicy } from '../../src/memory/capture';
import { NoteMemory } from '../../src/notes/memory';
import { noteRoutes } from '../../src/notes/routes';
import { errorHandler } from '../../src/obs/errors';
import { type Harness, harness } from '../support/harness';
import { type Rig, rig } from './support';

let r: Rig;
let h: Harness | undefined;
afterEach(async () => {
  await h?.close();
  h = undefined;
  await r?.cleanup();
});

const PUMPS = 'nbk_pumps';
const NOTE = [
  'Pump decisions',
  '',
  'We chose the P-300 pump for the north site.',
  '',
  'Always quote pump flow in litres a minute, never gallons.',
].join('\n');

async function setup(opts: { consider?: NoteMemory['consider']; priv?: boolean } = {}) {
  r = await rig({ notebooks: [{ id: PUMPS, title: 'Pumps' }] });
  if (opts.priv) r.priv.add(PUMPS);
  const spy: CaptureCandidate[] = [];
  h = await harness({ memory: true });
  const real = h.memory;
  const consider: NoteMemory['consider'] =
    opts.consider ??
    (async (c, o) => {
      spy.push(c);
      const p = await real?.consider(c, o);
      return p ? { id: p.id, status: p.status } : null;
    });
  const memory = new NoteMemory({
    svc: r.svc,
    reads: r.reads,
    consider,
    notebook: async (id) => ({ id, slug: 'test-notebook', title: 'Pumps' }),
  });
  const app = new Hono();
  app.onError(errorHandler);
  app.route(
    '/',
    noteRoutes({
      svc: r.svc,
      reads: r.reads,
      conv: r.conv,
      move: r.move,
      timeline: r.timeline,
      memory,
    }) as never,
  );
  const call = async (method: string, path: string, body?: unknown) =>
    app.request(path, {
      method,
      ...(body !== undefined && {
        body: JSON.stringify(body),
        headers: { 'content-type': 'application/json' },
      }),
    });
  const note = (await (
    await r.call('POST', `/notebooks/${PUMPS}/notes`, { title: 'Pump notes', content_md: NOTE })
  ).json()) as {
    id: string;
  };
  const proposals = async () =>
    (await h?.call<{ items: MemoryProposal[] }>('GET', '/memory/proposals'))?.body.items ?? [];
  return { call, note, spy, proposals, memory };
}

describe('Propose as memory', () => {
  it('makes a proposal from a paragraph, waiting in Memory, and writes nothing to memory itself', async () => {
    const { call, note, proposals } = await setup();
    const res = await call('POST', `/notes/${note.id}/memory`, { paragraph: 3 });
    expect(res.status).toBe(201);
    const reply = (await res.json()) as NoteMemoryProposalReply;
    expect(reply).toMatchObject({
      result: 'proposed',
      file: 'PROJECTS/test-notebook.md',
      text: 'Always quote pump flow in litres a minute, never gallons.',
    });
    const [p] = await proposals();
    expect(p).toMatchObject({
      id: reply.proposal_id,
      status: 'proposed',
      target_path: 'PROJECTS/test-notebook.md',
      text: expect.stringContaining('Always quote pump flow in litres a minute'),
    });
    // It says where the words are from.
    expect(p?.rationale).toContain('From your note "Pump notes", ¶3.');
    // Nothing was saved: the project's memory file does not hold it.
    const file = await h?.memory?.file('PROJECTS/test-notebook.md').catch(() => null);
    expect(JSON.stringify(file ?? '')).not.toContain('litres a minute');
  });

  it('takes a selection that is in the note as written, and refuses words that are not', async () => {
    const { call, note } = await setup();
    const ok = await call('POST', `/notes/${note.id}/memory`, { selection: 'only gallons' });
    expect(ok.status).toBe(404);
    expect(((await ok.json()) as { error: { code: string } }).error.code).toBe('note.selection_not_found');
    const good = await call('POST', `/notes/${note.id}/memory`, {
      selection: 'pump flow in litres a minute',
    });
    expect(good.status).toBe(201);
    expect(((await good.json()) as NoteMemoryProposalReply).text).toBe('pump flow in litres a minute');
    const gone = await call('POST', `/notes/${note.id}/memory`, { paragraph: 9 });
    expect(((await gone.json()) as { error: { code: string } }).error.code).toBe('note.paragraph_not_found');
    expect((await call('POST', '/notes/not_missing/memory', { paragraph: 1 })).status).toBe(404);
  });

  it('is only ever a proposal: the candidate is source content that memory never applies on its own, in any tier', async () => {
    const { call, note, spy } = await setup();
    await call('POST', `/notes/${note.id}/memory`, { paragraph: 2 });
    expect(spy).toHaveLength(1);
    const c = spy[0] as CaptureCandidate;
    expect(c).toMatchObject({ provenance: 'source_content', proposeOnly: true });
    expect(c.explicit).toBeUndefined();
    const decision = { op: 'add', text: c.text, rationale: '' } as const;
    for (const tier of ['manual', 'balanced', 'auto'] as const)
      expect(applyPolicy(c, decision, 0.1, 'auto_confident', tier, true)).toBe('propose');
  });

  it('says when a note an agent wrote in is the source', async () => {
    const { call, note, spy } = await setup();
    await r.svc.append(note.id, '\n\nUse the P-400 for the south site.', {
      kind: 'agent',
      name: 'agent:coder',
      run_id: 'run_1',
      model: 'm',
    });
    await call('POST', `/notes/${note.id}/memory`, { paragraph: 4 });
    expect(spy[0]?.note).toContain('An agent or another program has written in this note.');
    expect(spy[0]?.text).toContain('P-400');
  });

  it("keeps a private notebook's words in that notebook", async () => {
    const { call, note } = await setup({ priv: true });
    for (const scope of ['user', 'everywhere']) {
      const res = await call('POST', `/notes/${note.id}/memory`, { paragraph: 3, scope });
      expect(res.status).toBe(403);
      expect(((await res.json()) as { error: { code: string } }).error.code).toBe(
        'note.memory_scope_private',
      );
    }
    expect((await call('POST', `/notes/${note.id}/memory`, { paragraph: 3, scope: 'notebook' })).status).toBe(
      201,
    );
  });

  it('goes to your own preferences or to the rules you choose, when you say so', async () => {
    const { call, note } = await setup();
    const user = (await (
      await call('POST', `/notes/${note.id}/memory`, { paragraph: 3, scope: 'user' })
    ).json()) as NoteMemoryProposalReply;
    expect(user.file).toBe('USER.md');
    const rules = (await (
      await call('POST', `/notes/${note.id}/memory`, { paragraph: 2, scope: 'everywhere' })
    ).json()) as NoteMemoryProposalReply;
    expect(rules.file).toBe('AGENTS.md');
  });

  it('says plainly when nothing was proposed, and when one passage is too long to be one thing', async () => {
    const { call, note } = await setup({ consider: async () => null });
    const none = (await (
      await call('POST', `/notes/${note.id}/memory`, { paragraph: 2 })
    ).json()) as NoteMemoryProposalReply;
    expect(none).toMatchObject({ result: 'none', proposal_id: null, file: null });
    const long = (await (
      await r.call('POST', `/notebooks/${PUMPS}/notes`, { title: 'Long', content_md: 'word '.repeat(400) })
    ).json()) as { id: string };
    const res = await call('POST', `/notes/${long.id}/memory`, { paragraph: 1 });
    expect(res.status).toBe(422);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe(
      'note.memory_passage_too_long',
    );
  });

  it("is the paired window's alone: a script with the install key may not ask it", () => {
    expect(accessFor('POST', '/notes/not_1/memory')).toBe('session');
  });
});

describe('Add to a note', () => {
  it('adds your own words at the end, directly, even where agents only suggest', async () => {
    const { call, note } = await setup();
    expect(await r.svc.deps.index.agentEdits(PUMPS)).toBe('suggest');
    const res = await call('POST', `/notes/${note.id}/append`, { text: 'Check the gauge on Friday.' });
    expect(res.status).toBe(200);
    expect(((await res.json()) as { content_md: string }).content_md).toBe(
      `${NOTE}\nCheck the gauge on Friday.`,
    );
    // One commit, yours.
    const hist = (await (await r.call('GET', `/notes/${note.id}/history`)).json()) as {
      items: { op: string; actor: { kind: string } }[];
    };
    expect(hist.items[0]).toMatchObject({ op: 'append', actor: { kind: 'person' } });
    // Nothing was left waiting as a suggestion.
    expect(await r.svc.deps.index.suggestions(note.id, 'pending')).toEqual([]);
  });

  it('builds on the note as it is now, refuses empty words and a note that is not there', async () => {
    const { call, note } = await setup();
    await r.call('PATCH', `/notes/${note.id}`, { content_md: 'Changed meanwhile.', base_revision: 1 });
    const res = await call('POST', `/notes/${note.id}/append`, { text: 'More.' });
    expect(((await res.json()) as { content_md: string }).content_md).toBe('Changed meanwhile.\nMore.');
    expect((await call('POST', `/notes/${note.id}/append`, { text: '   ' })).status).toBe(400);
    expect((await call('POST', '/notes/not_missing/append', { text: 'x' })).status).toBe(404);
  });
});
