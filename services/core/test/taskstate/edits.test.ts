/**
 * ------------------------------------------------------------------
 *  Title    |  Task state: the fold of a person's edits and a refresh
 *  Ref      |  spec RL1 (3.7, 7, HO2b) · services/core/src/taskstate/fold.ts
 *  ID       |  core/test
 * ------------------------------------------------------------------
 *  Purpose  |  Rank (title, then model, then person) holds for the
 *           |  goal, the plan and the next step; a decision a person
 *           |  edited or removed is not brought back by a model; the
 *           |  cached rows written before these fields existed still
 *           |  read; and the same log folds to the same state.
 * ------------------------------------------------------------------
 */
import {
  hasStateBeyondTitle,
  STATE_EVENT_FIXTURES,
  StateEventBody,
  TaskState,
  upcastStateEvent,
} from '@nvx/contracts';
import { describe, expect, it } from 'vitest';
import { type applyEvent, decisionKey, emptyState, foldEvents } from '../../src/taskstate/fold';

type Body = Parameters<typeof applyEvent>[2];
const fold = (events: Body[]) =>
  foldEvents(
    null,
    events.map((body, i) => ({ seq: i + 1, body })),
  );

describe('rank: title, then model, then person', () => {
  it('lets a model replace the title but never a person', () => {
    const s = fold([
      { kind: 'goal.set', payload: { text: 'Thread title', source: 'title' } },
      { kind: 'goal.set', payload: { text: 'Model goal', source: 'model' } },
      { kind: 'goal.set', payload: { text: 'My goal', source: 'person' } },
      { kind: 'goal.set', payload: { text: 'Later model goal', source: 'model' } },
      { kind: 'goal.set', payload: { text: 'Later title', source: 'title' } },
    ]);
    expect(s.goal).toEqual({ text: 'My goal', source: 'person' });
  });

  it('holds for the plan and the next step too, and a person can change their own again', () => {
    const s = fold([
      { kind: 'plan.set', payload: { steps: ['model plan'], source: 'model' } },
      { kind: 'next.set', payload: { text: 'model next', source: 'model' } },
      { kind: 'plan.set', payload: { steps: ['my plan'], source: 'person' } },
      { kind: 'next.set', payload: { text: 'my next', source: 'person' } },
      { kind: 'plan.set', payload: { steps: ['later model plan'], source: 'model' } },
      { kind: 'next.set', payload: { text: 'later model next' } },
    ]);
    expect(s.plan).toEqual(['my plan']);
    expect(s.next).toBe('my next');
    const again = foldEvents(s, [
      { seq: 20, body: { kind: 'plan.set', payload: { steps: ['my second plan'], source: 'person' } } },
    ]);
    expect(again.plan).toEqual(['my second plan']);
  });

  it('treats a plan with no source (written before sources) as a model’s', () => {
    const s = fold([{ kind: 'plan.set', payload: { steps: ['old'] } }]);
    expect(s.plan_source).toBe('model');
  });
});

describe('decisions a person changed', () => {
  const decide = (what: string, why = 'because'): Body => ({ kind: 'decision.made', payload: { what, why } });

  it('edits in place, keeps the order, and remembers the old words so a refresh does not add them back', () => {
    const s = fold([
      decide('Keep the cookie name'),
      decide('Drop the proxy'),
      {
        kind: 'decision.edited',
        payload: { decision_seq: 1, what: 'Rename the cookie', why: 'Two apps read it' },
      },
    ]);
    expect(s.decisions.map((d) => [d.seq, d.what, d.why])).toEqual([
      [1, 'Rename the cookie', 'Two apps read it'],
      [2, 'Drop the proxy', 'because'],
    ]);
    expect(s.dismissed).toEqual([decisionKey('Keep the cookie name')]);
  });

  it('removes one and remembers it', () => {
    const s = fold([
      decide('One'),
      decide('Two'),
      { kind: 'decision.removed', payload: { decision_seq: 1 } },
    ]);
    expect(s.decisions.map((d) => d.what)).toEqual(['Two']);
    expect(s.dismissed).toEqual([decisionKey('One')]);
  });

  it('does nothing for a decision that is not there', () => {
    const base = fold([decide('One')]);
    const s = foldEvents(base, [
      { seq: 9, body: { kind: 'decision.edited', payload: { decision_seq: 7, what: 'x', why: 'y' } } },
      { seq: 10, body: { kind: 'decision.removed', payload: { decision_seq: 7 } } },
    ]);
    expect(s.decisions).toEqual(base.decisions);
    expect(s.dismissed).toEqual([]);
  });

  it('compares decisions without case or runs of spaces', () => {
    expect(decisionKey('  Keep   The Cookie ')).toBe(decisionKey('keep the cookie'));
  });
});

describe('a failed refresh', () => {
  it('is marked and cleared by the next good one, and leaves every line as it was', () => {
    const good = fold([
      { kind: 'goal.set', payload: { text: 'G', source: 'model' } },
      { kind: 'summary.refreshed', payload: { summary_ids: ['sum_1'] } },
    ]);
    const failed = foldEvents(good, [{ seq: 5, body: { kind: 'summary.failed', payload: {} } }]);
    expect(failed.refresh_failed_seq).toBe(5);
    expect(failed.refreshed_seq).toBe(good.refreshed_seq);
    expect({ ...failed, refresh_failed_seq: null, last_seq: 0 }).toEqual({ ...good, last_seq: 0 });
    const healed = foldEvents(failed, [
      { seq: 6, body: { kind: 'summary.refreshed', payload: { summary_ids: ['sum_2'] } } },
    ]);
    expect(healed.refresh_failed_seq).toBeNull();
    expect(healed.refreshed_seq).toBe(6);
  });
});

describe('the cached row and the log', () => {
  it('reads a row written before the new fields existed, with their defaults', () => {
    const { plan_source, next_source, dismissed, refresh_failed_seq, ...old } = emptyState();
    void [plan_source, next_source, dismissed, refresh_failed_seq];
    const read = TaskState.parse(old);
    expect(read.plan_source).toBeNull();
    expect(read.next_source).toBeNull();
    expect(read.dismissed).toEqual([]);
    expect(read.refresh_failed_seq).toBeNull();
  });

  it('folds the version 1 fixture, with the new kinds in it, the same way twice', () => {
    for (const fx of STATE_EVENT_FIXTURES) {
      const events = fx.events.map((e, i) => {
        const up = upcastStateEvent({ v: fx.v, body: e });
        return { seq: i + 1, body: StateEventBody.parse(up?.body) };
      });
      expect(foldEvents(null, events)).toEqual(foldEvents(null, structuredClone(events)));
      // The edit in the fixture reached decision 2, and the failed refresh was marked.
      const s = foldEvents(null, events);
      expect(s.decisions[0]?.why).toBe('Two apps read it');
      expect(s.refresh_failed_seq).not.toBeNull();
    }
  });

  it('shows the Task tab only for state that is more than the title', () => {
    expect(hasStateBeyondTitle(fold([{ kind: 'goal.set', payload: { text: 'T', source: 'title' } }]))).toBe(
      false,
    );
    // Recording sources, notes, memory, approvals and steps alone does not.
    expect(
      hasStateBeyondTitle(
        fold([
          { kind: 'goal.set', payload: { text: 'T', source: 'title' } },
          { kind: 'source.used', payload: { id: 'src_1', version: null } },
          { kind: 'note.touched', payload: { note_id: 'n', ref: 'abc1234' } },
          { kind: 'memory.proposed', payload: { proposal_id: 'p' } },
          { kind: 'approval.opened', payload: { id: 'a', what: 'fs.write' } },
          { kind: 'step.starting', payload: { step: 1, key: 'k', tool: null } },
        ]),
      ),
    ).toBe(false);
    for (const body of [
      { kind: 'goal.set', payload: { text: 'G', source: 'model' } },
      { kind: 'decision.made', payload: { what: 'w', why: 'y' } },
      { kind: 'item.opened', payload: { item_id: 'i', item_kind: 'todo', text: 't' } },
      { kind: 'next.set', payload: { text: 'n' } },
      { kind: 'plan.set', payload: { steps: ['s'] } },
      {
        kind: 'file.touched',
        payload: { path: 'a.ts', hash_before: null, hash_after: null, status: 'applied', call_id: null },
      },
    ] as Body[])
      expect(hasStateBeyondTitle(fold([body]))).toBe(true);
  });
});
