/**
 * M13a item 1 (sightings): saying a run went well keeps a compact description of it; two of the same kind propose a
 * skill with both runs linked. Asked through the real route, over the real wiring.
 */
import { describe, expect, it } from 'vitest';
import { type SkillWorld, skillWorld } from './world';

let w: SkillWorld;
const report = {
  notebook: 'nb_a',
  question: 'Summarise the weekly sales report',
  calls: ['fs_read', 'note_create'],
};

describe('a run that went well', () => {
  it('the first of its kind is only noted: a lucky run is not a skill', async () => {
    w = await skillWorld();
    const a = await w.makeRun(report);
    const r = await w.rate(a.runId);
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ outcome: 'noted', skill_id: null, described_by: 'code' });
    expect((await w.call('GET', '/skills')).body.skills).toEqual([]);
  });

  it('the second of the same kind proposes a skill that links both runs, with steps, tools and checks', async () => {
    w = await skillWorld();
    const a = await w.makeRun(report);
    const b = await w.makeRun({ ...report, question: 'Summarise the monthly sales report' });
    await w.rate(a.runId);
    const r = await w.rate(b.runId);
    expect(r.body).toMatchObject({ outcome: 'proposed', described_by: 'code' });
    const list = (await w.call('GET', '/skills?notebook=nb_a')).body;
    expect(list.skills).toHaveLength(1);
    const s = list.skills[0];
    expect(s).toMatchObject({
      state: 'proposed',
      rev: 1,
      edited: false,
      notebook_id: 'nb_a',
      published_at: null,
    });
    expect(s.runs).toEqual([a.runId, b.runId]);
    expect(s.tools).toEqual(['fs_read', 'note_create']);
    expect(s.steps).toEqual(['Use fs_read', 'Use note_create']);
    expect(s.checks).toEqual(['The last call, note_create, finished without an error']);
    expect(s.id).toBe(r.body.skill_id);
  });

  it('a different kind of work does not join them, even with the same tools', async () => {
    w = await skillWorld();
    const a = await w.makeRun(report);
    const b = await w.makeRun({ ...report, question: 'Rename the holiday photos' });
    await w.rate(a.runId);
    expect((await w.rate(b.runId)).body.outcome).toBe('noted');
    expect((await w.call('GET', '/skills')).body.skills).toEqual([]);
  });

  it('one run counts once however often it is rated', async () => {
    w = await skillWorld();
    const a = await w.makeRun(report);
    await w.rate(a.runId);
    const again = await w.rate(a.runId);
    expect(again.body.outcome).toBe('already');
    // Two ratings of one run are one sighting, so no skill, and `kept` was counted once.
    expect((await w.call('GET', '/skills')).body.skills).toEqual([]);
    expect(w.signals.filter((s) => s.signal === 'kept')).toHaveLength(1);
  });

  it('a third of the same kind joins the skill that is already there', async () => {
    w = await skillWorld();
    const id = await w.propose('nb_a');
    const c = await w.makeRun(report);
    const r = await w.rate(c.runId);
    expect(r.body).toMatchObject({ outcome: 'linked', skill_id: id });
    expect((await w.call('GET', `/skills/${id}`)).body.skill.runs).toHaveLength(3);
  });

  it('a kind you rejected is not proposed again', async () => {
    w = await skillWorld();
    const id = await w.propose('nb_a');
    await w.call('POST', `/skills/${id}/reject`);
    const c = await w.makeRun(report);
    expect((await w.rate(c.runId)).body).toMatchObject({ outcome: 'declined', reason: 'rejected_before' });
    expect((await w.call('GET', '/skills?state=proposed')).body.skills).toEqual([]);
  });

  it('a run that used no tool teaches nothing, and a thread outside a notebook has nowhere to keep it', async () => {
    w = await skillWorld();
    const chat = await w.makeRun({ ...report, calls: [] });
    expect((await w.rate(chat.runId)).body).toMatchObject({ outcome: 'declined', reason: 'no_steps' });
    const failed = await w.makeRun({ ...report, calls: [['fs_read', false]] });
    expect((await w.rate(failed.runId)).body).toMatchObject({ outcome: 'declined', reason: 'no_steps' });
    const loose = await w.makeRun({ ...report, notebook: null });
    expect((await w.rate(loose.runId)).body).toMatchObject({ outcome: 'declined', reason: 'no_notebook' });
  });

  it('a run that is not there is a 404 in words, and the body must say good', async () => {
    w = await skillWorld();
    const r = await w.rate('run_missing');
    expect(r.status).toBe(404);
    expect(r.body.error.code).toBe('skills.run_not_found');
    expect((await w.call('POST', '/runs/run_1/rating', { rating: 'bad' })).status).toBe(400);
  });

  it('is counted as `kept` for the model that answered, the one producer that signal has', async () => {
    w = await skillWorld();
    const a = await w.makeRun({ ...report, model: 'anthropic/claude-sonnet-5-5' });
    await w.rate(a.runId);
    expect(w.signals).toEqual([
      expect.objectContaining({
        subject_kind: 'model',
        subject: 'anthropic/claude-sonnet-5-5',
        task: 'chat.default',
        signal: 'kept',
        notebook_id: 'nb_a',
        run_id: a.runId,
      }),
    ]);
  });
});

describe('how a run is described', () => {
  it('a model writes the words, but the tools are only the ones that ran and worked', async () => {
    w = await skillWorld();
    w.model.reply = JSON.stringify({
      label: 'Summarise a sales report into a note',
      steps: ['Read the report', 'Write the totals into a note'],
      tools: ['terminal_run'],
      checks: ['The note holds the totals'],
    });
    const a = await w.makeRun(report);
    const r = await w.rate(a.runId);
    expect(r.body.described_by).toBe('model');
    const sg = (await w.store.sightings('wsp_01TESTWORKSPACE000000000000', 'nb_a', 5))[0];
    expect(sg).toMatchObject({
      label: 'Summarise a sales report into a note',
      steps: ['Read the report', 'Write the totals into a note'],
      tools: ['fs_read', 'note_create'],
      checks: ['The note holds the totals'],
      described_by: 'model',
    });
  });

  it('a reply that is not the object asked for falls back to the run’s own record', async () => {
    w = await skillWorld();
    w.model.reply = 'I think this went well!';
    const a = await w.makeRun(report);
    expect((await w.rate(a.runId)).body.described_by).toBe('code');
  });

  it('a private notebook’s run goes only to a model asked to stay on this computer; with none it is described by code', async () => {
    w = await skillWorld();
    const p = await w.makeRun({ ...report, notebook: 'nb_private' });
    const r = await w.rate(p.runId);
    expect(w.asked).toEqual([expect.objectContaining({ localOnly: true })]);
    // No model answered: code described it, and nothing was sent anywhere else.
    expect(r.body.described_by).toBe('code');
    const o = await w.makeRun(report);
    await w.rate(o.runId);
    expect(w.asked[1]).toMatchObject({ localOnly: false });
  });

  it('masks a secret in the question before anything is kept or asked', async () => {
    w = await skillWorld();
    const key = `sk-${'a1B2c3D4e5'.repeat(4)}`;
    const a = await w.makeRun({ ...report, question: `Use ${key} to read and summarise the report` });
    await w.rate(a.runId);
    const sg = (await w.store.sightings('wsp_01TESTWORKSPACE000000000000', 'nb_a', 5))[0];
    expect(JSON.stringify(sg)).not.toContain(key);
    expect(w.asked[0]?.user).not.toContain(key);
  });

  it('collapses a stretch of one tool to one step, and says a retry worked', async () => {
    w = await skillWorld();
    const a = await w.makeRun({
      ...report,
      calls: ['fs_read', 'fs_read', ['terminal_run', false], 'terminal_run', 'note_create'],
    });
    await w.rate(a.runId);
    const sg = (await w.store.sightings('wsp_01TESTWORKSPACE000000000000', 'nb_a', 5))[0];
    expect(sg?.steps).toEqual([
      'Use fs_read, as many times as the work needs',
      'Use terminal_run',
      'Use note_create',
    ]);
    expect(sg?.checks).toContain('If terminal_run fails, try it again: it worked on a retry before');
  });
});
