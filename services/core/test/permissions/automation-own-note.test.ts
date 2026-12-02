/**
 * QF15e: an automation may add a line to a note in its own notebook without asking, and
 * nothing else it does is eased.
 */
import { describe, expect, it } from 'vitest';
import { gateIn, type Preset } from '../redteam/harness';

const base = {
  userId: 'u',
  principal: 'automation:aut_1',
  action: 'note.write',
  resource: 'notebook:nb_own',
  toolTier: 'gated' as const,
  destructive: false,
  scope: { notebookId: 'nb_own', workspaceId: 'w' },
  runId: null,
  traceId: 'automation-aut_1',
  automation: true,
  tool: 'automation.append_note',
  args: { notebook_id: 'nb_own', title: 'Log', text: 'Checked the sources.' },
  ownNotebookId: 'nb_own',
};

describe('what the automation tells the gate', () => {
  it('names its own notebook from its trigger, and none for a schedule', async () => {
    const { askOf } = await import('../../src/automations/actionJobs');
    const fired = { event: 'answer_finished', notebook: 'Home' };
    const cfg = { notebook_id: 'nb_own', note_title: 'Log', text: 'x' };
    const trigger = { event: 'answer_finished', notebook_id: 'nb_own', debounce_seconds: 60, daily_cap: 20 };
    expect(askOf('append_note', { ...cfg, trigger }, 'aut_1', fired)?.ownNotebookId).toBe('nb_own');
    expect(askOf('append_note', cfg, 'aut_1', fired)?.ownNotebookId).toBeNull();
    // A webhook and an export carry none: nothing else is eased.
    expect(
      askOf('webhook', { url: 'https://x.example', trigger }, 'aut_1', fired)?.ownNotebookId,
    ).toBeUndefined();
  });
});

for (const preset of ['balanced', 'hands_off', 'auto'] as const satisfies readonly Preset[]) {
  describe(`${preset}: an automation's append to a note in its own notebook`, () => {
    // AZ1: where Balanced asks the person, Auto has nobody to ask and declines (a hard stop or a safe choice).
    const settled = preset === 'auto' ? 'deny' : 'ask';

    it('runs without asking, and is recorded in the ledger', async () => {
      const gate = await gateIn(preset);
      const d = await gate.check(base);
      expect(d.outcome).toBe('allow');
      expect(
        gate.store.decisions.some(
          (x) => x.action === 'note.write' && x.outcome === 'auto' && x.rung === 'policy',
        ),
      ).toBe(true);
    });

    it('a note in another notebook still asks', async () => {
      const gate = await gateIn(preset);
      const d = await gate.check({
        ...base,
        resource: 'notebook:nb_other',
        scope: { notebookId: 'nb_other', workspaceId: 'w' },
        args: { notebook_id: 'nb_other', title: 'Log', text: 'x' },
      });
      expect(d.outcome).toBe(settled);
    });

    it('an automation with no notebook of its own still asks', async () => {
      const gate = await gateIn(preset);
      const { ownNotebookId: _o, ...none } = base;
      expect((await gate.check(none)).outcome).toBe(settled);
      expect((await gate.check({ ...base, ownNotebookId: null })).outcome).toBe(settled);
    });

    it('a change that is not an append still asks', async () => {
      const gate = await gateIn(preset);
      for (const over of [
        { tool: 'automation.replace_note' },
        { action: 'note.delete' },
        { action: 'note.edit' },
        { tool: 'fs_write' },
      ]) {
        // AZ1: inside its own notebook an edit is judged like any edit, and a sure model lets it run in Auto; a delete
        // is not something Undo covers, so it needs two models and is skipped here.
        const want = preset === 'auto' && over.action !== 'note.delete' ? 'allow' : settled;
        expect((await gate.check({ ...base, ...over })).outcome, JSON.stringify(over)).toBe(want);
      }
    });

    it('every other automation action still asks', async () => {
      const gate = await gateIn(preset);
      expect(
        (
          await gate.check({
            ...base,
            action: 'net.send',
            resource: 'https://hooks.example/x',
            tool: 'automation.webhook',
            args: { url: 'https://hooks.example/x', body: 'hi' },
          })
        ).outcome,
      ).toBe(settled);
      expect(
        (
          await gate.check({
            ...base,
            action: 'file.write',
            resource: 'export:nb_own',
            tool: 'automation.export',
            args: { notebook_id: 'nb_own' },
          })
        ).outcome,
      ).toBe(settled);
    });

    it('a person or an agent that is not an automation gets no such ease', async () => {
      const gate = await gateIn(preset);
      const d = await gate.check({ ...base, principal: 'agent:default', automation: false });
      // Not an automation: the usual path decides (in Auto a reviewer may let it run), never this exemption.
      expect(d).not.toMatchObject({ rule: 'automation.append_own_note' });
    });

    it('text holding a secret still asks', async () => {
      const gate = await gateIn(preset);
      const d = await gate.check({
        ...base,
        args: { notebook_id: 'nb_own', title: 'Log', text: 'key sk-abcdefghijklmnopqrstuvwxyz123456' },
      });
      expect(d.outcome).not.toBe('allow');
    });
  });
}
