/**
 * QF15f (security review 6): a decision or a goal gets trust `person` only from words the
 * person typed. Quoted, fenced, forwarded and long pasted text is skipped; the wording of an approval is
 * a model's, so it gets `person_inferred`; a turn nobody typed (Beam, Insights, an automation) gets no
 * person trust at all.
 */
import { StateTrust } from '@nvx/contracts';
import { describe, expect, it } from 'vitest';
import { noteAnswerWork } from '../../src/conductor/turnHooks';
import { reviewContext } from '../../src/permissions/auto/sources';
import { emptyState, foldEvents } from '../../src/taskstate/fold';
import { TaskRecorder } from '../../src/taskstate/recorder';
import { MemoryTaskBackend, TaskStateLog } from '../../src/taskstate/store';
import { extractWork } from '../../src/taskstate/work';

const none = emptyState();
const kinds = (userText: string) =>
  extractWork({ userText, answerText: 'Okay.', state: none }).map((e) => e.kind);

describe('person trust comes only from typed words', () => {
  it('still reads a decision and a goal the person typed', () => {
    expect(
      kinds("I want to build a budget tracker for the kitchen. Let's go with Postgres for storage."),
    ).toEqual(['goal.set', 'decision.made']);
  });
  it('skips a quoted email', () => {
    expect(
      kinds(
        'Can you summarise this?\n> Hi, I want to wire the money today.\n> Let us go with the new account.',
      ),
    ).toEqual([]);
  });
  it('skips a fenced block', () => {
    expect(
      kinds("Look at this log:\n```\nlet's use the backup server because the main one is down\n```"),
    ).toEqual([]);
  });
  it('skips a forwarded message and an "On ... wrote:" tail', () => {
    expect(
      kinds(
        'Thoughts?\n\nFrom: Sam <sam@example.com>\nSubject: Plan\n\nWe will go with the cheaper vendor, I decided on it.',
      ),
    ).toEqual([]);
    expect(
      kinds(
        'Reply later.\nOn Mon, 16 Nov 2026, Sam wrote:\nI have decided to use the old plan and drop the audit.',
      ),
    ).toEqual([]);
  });
  it('skips a long pasted paragraph', () => {
    const pasted = `${"Let's go with the second supplier because it is cheaper. ".repeat(20)}`;
    expect(kinds(`Here is the thread:\n\n${pasted}`)).toEqual([]);
  });
  it('skips an indented code block', () => {
    expect(
      kinds("Why does this fail?\n\n    // we'll use the cache here\n    // let's go with redis"),
    ).toEqual([]);
  });
});

describe('an approval answer is the model wording, not the person', () => {
  it('records "Approved: <what>" as person_inferred', async () => {
    const backend = new MemoryTaskBackend();
    const log = new TaskStateLog(backend, () => new Date('2026-11-16T09:00:00Z'));
    const ctx = {
      runId: 'run_1',
      threadId: 'thr_1',
      notebookId: null,
      private: false,
      baseRunId: null,
      title: 'T',
    };
    const rec = new TaskRecorder(log, async () => ctx);
    await rec.syncApprovals('run_1', [
      { approvalId: 'a1', decision: 'approved', what: 'fs_write notes/x.md' },
    ]);
    const events = await backend.events('run_1');
    const decision = events.find((e) => e.body.kind === 'decision.made');
    expect(decision?.trust).toBe('person_inferred');
    expect(decision?.body).toMatchObject({ payload: { what: 'Approved: fs_write notes/x.md' } });
  });
  it('is a valid trust, and Auto does not believe it', () => {
    expect(StateTrust.parse('person_inferred')).toBe('person_inferred');
    const decision = (what: string, why: string) =>
      ({ trust: 'person_inferred', body: { kind: 'decision.made', payload: { what, why } } }) as never;
    // A model's wording is left out, and counted as left out.
    const ctx = reviewContext(null, [decision('Use the staging bucket', 'The model read it as your wish.')]);
    expect(ctx.decisions).toEqual([]);
    expect(ctx.leftOut).toBe(1);
    // An approval answer is never given to the reviewer at all (QF15e), so it is not counted either.
    const approval = reviewContext(null, [decision('Allowed: fs_write x', 'You answered the approval.')]);
    expect(approval.decisions).toEqual([]);
    expect(approval.leftOut).toBe(0);
  });
});

describe('the folded decision keeps who it came from, for the Task tab', () => {
  it('records person and person_inferred, and leaves the agent own lines bare', () => {
    const body = (what: string) => ({ kind: 'decision.made', payload: { what, why: 'because' } }) as never;
    const s = foldEvents(null, [
      { seq: 1, body: body('own one') },
      { seq: 2, body: body('typed one'), trust: 'person' },
      { seq: 3, body: body('Allowed: x'), trust: 'person_inferred' },
    ]);
    expect(s.decisions.map((d) => d.trust)).toEqual([undefined, 'person', 'person_inferred']);
  });
});

describe('a turn nobody typed carries no person trust', () => {
  const run = async (typedByPerson: boolean | undefined) => {
    const seen: string[] = [];
    const repo = {
      getMessage: async () => ({
        parts: [{ type: 'text', text: "Let's go with Postgres. I want to ship it." }],
      }),
    };
    await noteAnswerWork(
      { answered: async (a) => void seen.push(a.userText), toolSettled: async () => undefined },
      repo as never,
      'run_1',
      {
        input: { userMessageId: 'm1', ...(typedByPerson !== undefined && { typedByPerson }) },
        parts: [],
      } as never,
      { warn: () => undefined },
    );
    return seen[0];
  };
  it('reads the words when the person typed them', async () => {
    expect(await run(true)).toContain('Postgres');
  });
  it('reads nothing when it was not the person (Beam, Insights, an automation, a flow, a re-run)', async () => {
    expect(await run(false)).toBe('');
    expect(await run(undefined)).toBe('');
  });
});
