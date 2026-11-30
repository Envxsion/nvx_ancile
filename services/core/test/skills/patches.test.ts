/**
 * M13a item 3 (patches): a run that finds a published skill out of date proposes a patch (the exact old passage and
 * the new one). It fails when the passage matches more than once or the skill changed since it was read; it passes
 * the secret cleaner; it never touches a skill you edited; you see the diff before it applies; a background run or a
 * helper can only read. Asked through the tool an agent uses (decided by the real gate) and the routes you use.
 */
import { describe, expect, it } from 'vitest';
import { type SkillWorld, skillWorld } from './world';

let w: SkillWorld;
let skill: string;
let run: string;

/** A published skill and a run you started. */
async function setup(opts: { runKind?: string } = {}) {
  w = await skillWorld();
  skill = await w.propose('nb_a');
  await w.call('POST', `/skills/${skill}/publish`);
  run = (
    await w.makeRun({
      notebook: 'nb_a',
      question: 'Check the report again',
      calls: ['fs_read'],
      ...(opts.runKind && { kind: opts.runKind }),
    })
  ).runId;
}

const patch = (over: Record<string, unknown> = {}, o: { runId?: string; notebook?: string | null } = {}) =>
  w.use(
    'skill_patch',
    { skill, base_rev: 1, old: 'Use note_create', new: 'Use note_append', ...over },
    { runId: o.runId ?? run, ...(o.notebook !== undefined && { notebook: o.notebook }) },
  );

const detail = async () => (await w.call('GET', `/skills/${skill}`)).body;

describe('proposing a patch', () => {
  it('is held for you: the skill is not changed, and the patch is there to see', async () => {
    await setup();
    const r = await patch();
    expect(r.outcome).toBe('ask'); // a change asks, like any write an agent proposes
    expect(r.error).toBeUndefined();
    expect(r.result).toMatchObject({ ok: true, held: true });
    const d = await detail();
    expect(d.text).toContain('2. Use note_create');
    expect(d.skill).toMatchObject({ rev: 1, edited: false, pending_patches: 1 });
    expect(d.patches).toEqual([
      expect.objectContaining({
        id: r.result.patch_id,
        base_rev: 1,
        old: 'Use note_create',
        new: 'Use note_append',
        state: 'pending',
        run_id: run,
        cleaned: false,
      }),
    ]);
  });

  it('reads the revision from skill_read, which is the one the patch must name', async () => {
    await setup();
    const read = (await w.use('skill_read', { name: skill })).result;
    const r = await patch({ base_rev: read.rev });
    expect(r.result.ok).toBe(true);
  });

  it('fails when the passage matches more than once, and when it matches nowhere', async () => {
    await setup();
    // "Use " opens both steps
    const many = await patch({ old: 'Use ' });
    expect(many.error?.code).toBe('skills.patch_ambiguous');
    expect(many.error?.context).toEqual({ matches: 2 });
    const none = await patch({ old: 'Use fs_write' });
    expect(none.error?.code).toBe('skills.patch_not_found');
    expect((await detail()).patches).toEqual([]);
  });

  it('fails when the skill changed since it was read', async () => {
    await setup();
    // you changed it after the agent read it: revision 2, and an agent's patch never touches an edited skill
    await w.call('PATCH', `/skills/${skill}`, { checks: ['Totals match the report'] });
    const stale = await patch({ base_rev: 1 });
    expect(stale.error?.code).toBe('skills.patch_edited');
    expect((await detail()).patches).toEqual([]);
  });

  it('fails on an older revision, naming the right one to read again', async () => {
    await setup();
    const first = await patch();
    await w.call('POST', `/skills/${skill}/patches/${first.result.patch_id}/apply`, { seen_rev: 1 });
    const old = await patch({ base_rev: 1, old: 'Use fs_read', new: 'Use fs_list' });
    expect(old.error?.code).toBe('skills.patch_stale');
    const ok = await patch({ base_rev: 2, old: 'Use fs_read', new: 'Use fs_list' });
    expect(ok.result?.ok).toBe(true);
  });

  it('never touches a skill you edited, and says so', async () => {
    await setup();
    await w.call('PATCH', `/skills/${skill}`, { name: 'Weekly sales summary' });
    const r = await patch({ base_rev: 2 });
    expect(r.error?.code).toBe('skills.patch_edited');
    expect(r.error?.title).toBe('You edited this skill, so it is left alone');
  });

  it('only a published skill can be patched', async () => {
    w = await skillWorld();
    skill = await w.propose('nb_a');
    run = (await w.makeRun({ notebook: 'nb_a', question: 'x', calls: ['fs_read'] })).runId;
    expect((await patch()).error?.code).toBe('skills.patch_not_published');
  });

  it('a change that leaves something that is not a skill is refused, and so is one that changes nothing', async () => {
    await setup();
    const breaks = await patch({ old: 'Tools: fs_read, note_create', new: 'Anything goes' });
    expect(breaks.error?.code).toBe('skills.patch_breaks');
    // Every step taken out leaves no skill; taking one out is fine (the steps are renumbered when it applies).
    const empty = await patch({ old: 'Steps:\n1. Use fs_read\n2. Use note_create\n', new: '' });
    expect(empty.error?.code).toBe('skills.patch_breaks');
    const same = await patch({ old: 'Use note_create', new: 'Use note_create' });
    expect(same.error?.code).toBe('skills.patch_nothing');
    expect((await detail()).patches).toEqual([]);
    expect((await patch({ old: '1. Use fs_read\n', new: '' })).result?.ok).toBe(true);
  });

  it('at most ten wait at once', async () => {
    await setup();
    for (let i = 0; i < 10; i++) expect((await patch({ new: `Use note_append ${i}` })).result?.ok).toBe(true);
    expect((await patch()).error?.code).toBe('skills.patch_waiting');
  });
});

describe('secrets', () => {
  it('the new passage goes through the secret cleaner, and the patch says it did', async () => {
    await setup();
    const key = `sk-${'a1B2c3D4e5'.repeat(4)}`;
    const r = await patch({ new: `Use note_append with ${key}` });
    expect(r.result.cleaned).toContain('masked');
    const d = await detail();
    expect(JSON.stringify(d)).not.toContain(key);
    expect(d.patches[0].cleaned).toBe(true);
    await w.call('POST', `/skills/${skill}/patches/${d.patches[0].id}/apply`, { seen_rev: 1 });
    expect(JSON.stringify(await detail())).not.toContain(key);
  });
});

describe('who may write', () => {
  it.each(['automation', 'research', 'factcheck', 'diagnostic', 'flow_try', 'claude_code', 'engine'])(
    'a %s run can only read',
    async (kind) => {
      await setup();
      const bg = (await w.makeRun({ notebook: 'nb_a', question: 'x', calls: ['fs_read'], kind })).runId;
      const r = await patch({}, { runId: bg });
      expect(r.error?.code).toBe('skills.read_only_run');
      expect((await w.use('skill_read', { name: skill }, { runId: bg })).result.ok).toBe(true);
      expect((await detail()).patches).toEqual([]);
    },
  );

  it('a chat turn an automation started, or one you did not type (Beam, a flow test, a comment sent to an agent), can only read', async () => {
    await setup();
    for (const how of [{ automation: true }, { typed: false }, { automation: true, typed: true }]) {
      const bg = (await w.makeRun({ notebook: 'nb_a', question: 'x', calls: ['fs_read'], ...how })).runId;
      const r = await patch({}, { runId: bg });
      expect(r.error?.code, JSON.stringify(how)).toBe('skills.read_only_run');
    }
    expect((await detail()).patches).toEqual([]);
    // the same kind of run, typed by you, may
    const mine = (await w.makeRun({ notebook: 'nb_a', question: 'x', calls: ['fs_read'] })).runId;
    expect((await patch({}, { runId: mine })).result?.ok).toBe(true);
  });

  it('a call with no run (a helper reaching the tool another way) can only read', async () => {
    await setup();
    const r = await w.use('skill_patch', {
      skill,
      base_rev: 1,
      old: 'Use note_create',
      new: 'Use note_append',
    });
    expect(r.error?.code).toBe('skills.read_only_run');
    expect(
      (await w.use('skill_patch', { skill, base_rev: 1, old: 'a', new: 'b' }, { runId: 'run_gone' })).error
        ?.code,
    ).toBe('skills.read_only_run');
  });

  it('work you started, in a thread or as an agent, may propose', async () => {
    await setup();
    for (const kind of ['chat_turn', 'agent']) {
      const r = (await w.makeRun({ notebook: 'nb_a', question: 'x', calls: ['fs_read'], kind })).runId;
      expect((await patch({ new: `Use note_append ${kind}` }, { runId: r })).result?.ok).toBe(true);
    }
  });

  it('a run in another notebook cannot reach this notebook’s skill', async () => {
    await setup();
    const other = (await w.makeRun({ notebook: 'nb_b', question: 'x', calls: ['fs_read'] })).runId;
    const r = await patch({}, { runId: other, notebook: 'nb_b' });
    expect(r.error?.code).toBe('skills.not_found');
  });

  it('a bad call says what is wrong', async () => {
    await setup();
    const r = await w.use('skill_patch', { skill }, { runId: run });
    expect(r.error?.code).toBe('skills.bad_args');
  });
});

describe('seeing the diff and applying', () => {
  it('Apply replaces the one passage, goes up a revision, keeps the skill unedited, and closes the others', async () => {
    await setup();
    const a = await patch();
    const b = await patch({ old: 'Use fs_read', new: 'Use fs_list' });
    const r = await w.call('POST', `/skills/${skill}/patches/${a.result.patch_id}/apply`, { seen_rev: 1 });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ rev: 2, edited: false, state: 'published', pending_patches: 0 });
    const d = await detail();
    expect(d.text).toContain('2. Use note_append');
    expect(d.text).not.toContain('Use note_create\nTools');
    expect(d.patches.find((p: { id: string }) => p.id === a.result.patch_id).state).toBe('applied');
    // the other was written against words that are gone
    expect(d.patches.find((p: { id: string }) => p.id === b.result.patch_id).state).toBe('rejected');
    const again = await w.call('POST', `/skills/${skill}/patches/${b.result.patch_id}/apply`, {
      seen_rev: 2,
    });
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe('skills.patch_decided');
    // an agent reading it now reads the patched words
    expect((await w.use('skill_read', { name: skill })).result.text).toContain('Use note_append');
  });

  it('applies only against the revision you were looking at', async () => {
    await setup();
    const a = await patch();
    const r = await w.call('POST', `/skills/${skill}/patches/${a.result.patch_id}/apply`, { seen_rev: 7 });
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe('skills.patch_seen_other');
    expect((await detail()).skill.rev).toBe(1);
    expect((await w.call('POST', `/skills/${skill}/patches/${a.result.patch_id}/apply`, {})).status).toBe(
      400,
    );
  });

  it('does not apply to a skill you edited after the patch was waiting; your edit closed it', async () => {
    await setup();
    const a = await patch();
    await w.call('PATCH', `/skills/${skill}`, { name: 'Mine now' });
    const r = await w.call('POST', `/skills/${skill}/patches/${a.result.patch_id}/apply`, { seen_rev: 2 });
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe('skills.patch_decided');
    expect((await detail()).text).toContain('Use note_create');
  });

  it('Reject closes one and leaves the skill alone', async () => {
    await setup();
    const a = await patch();
    const r = await w.call('POST', `/skills/${skill}/patches/${a.result.patch_id}/reject`);
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ rev: 1, pending_patches: 0 });
    expect((await detail()).patches[0].state).toBe('rejected');
    expect(
      (await w.call('POST', `/skills/${skill}/patches/${a.result.patch_id}/reject`)).body.error.code,
    ).toBe('skills.patch_decided');
  });

  it('a patch of another skill is not found', async () => {
    await setup();
    const a = await patch();
    const r = await w.call('POST', `/skills/skl_nope/patches/${a.result.patch_id}/apply`, { seen_rev: 1 });
    expect(r.status).toBe(404);
  });

  it('rejecting a skill closes what waits on it', async () => {
    await setup();
    await patch();
    await w.call('POST', `/skills/${skill}/reject`);
    expect((await detail()).patches[0].state).toBe('rejected');
  });
});
