/**
 * ------------------------------------------------------------------
 *  Title    |  Tests: the side space's actions and the answer in view
 *  Ref      |  UX1a §8 (commands Keystone finds) · §3 (they follow as you scroll)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Each side-space action is in the registry and runs by
 *           |  its id, only beside a thread; closing is one step
 *           |  and Undo takes it back; the pane that follows the
 *           |  answer in view picks the right one and does no work
 *           |  while nothing watches.
 * ------------------------------------------------------------------
 */

import { ALL_ACTIONS } from '@nvx/contracts/key-actions-registry';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { useNotify } from '../../src/state/notify';
import { pickAnswer, useAnswerInView, watchAnswer } from '../../src/thread/answerInView';
import { runLayoutAction } from '../../src/workspace/commands';
import { citationsOf, stepsOf } from '../../src/workspace/SidePanes';
import { sideSurfaces } from '../../src/workspace/sideSpace';
import { resetWorkspace, setSideContext, undo, useWorkspace } from '../../src/workspace/store';
import { single } from '../../src/workspace/tree';

const side = () => sideSurfaces(useWorkspace.getState().layout);

beforeEach(() => {
  resetWorkspace(single());
  setSideContext('nb', 'wide');
});
afterEach(() => resetWorkspace());

describe('the side space actions', () => {
  const ids = [
    'open-cited-pane',
    'open-why-pane',
    'open-steps-pane',
    'open-second-thread',
    'close-side-space',
  ];

  it('are in the registry, with a label', () => {
    for (const id of ids) expect(ALL_ACTIONS.find((a) => a.id === id)?.label, id).toBeTruthy();
  });

  it('open one pane each beside a thread, and nothing opens by itself', () => {
    expect(side()).toEqual([]);
    expect(runLayoutAction('open-cited-pane', { contextual: true })).toBe(true);
    expect(runLayoutAction('open-steps-pane', { contextual: true })).toBe(true);
    expect(side()).toEqual(['panel:cited', 'panel:steps']);
  });

  it('say so and change nothing when no thread or notebook is on screen', () => {
    const before = useNotify.getState().history.length;
    expect(runLayoutAction('open-why-pane', { contextual: false })).toBe(true);
    expect(side()).toEqual([]);
    expect(useNotify.getState().history.length).toBeGreaterThan(before);
  });

  it('open a pane to choose a second thread in, in a column of its own', () => {
    runLayoutAction('open-cited-pane', { contextual: true });
    runLayoutAction('open-second-thread', { contextual: true });
    expect(useWorkspace.getState().layout.focus).toMatch(/^pick:/);
  });

  it('close everything in one step, and Undo brings it back', () => {
    runLayoutAction('open-cited-pane', { contextual: true });
    runLayoutAction('open-why-pane', { contextual: true });
    runLayoutAction('close-side-space', { contextual: true });
    expect(side()).toEqual([]);
    undo();
    expect(side()).toEqual(['panel:cited', 'panel:why']);
  });
});

describe('the answer in view', () => {
  it('is the last answer that starts above the reading line, else the first answer', () => {
    const rows = [
      { id: 'q1', assistant: false, top: -400 },
      { id: 'a1', assistant: true, top: -380 },
      { id: 'q2', assistant: false, top: 40 },
      { id: 'a2', assistant: true, top: 90 },
      { id: 'a3', assistant: true, top: 900 },
    ];
    expect(pickAnswer(rows, 300)).toBe('a2');
    expect(pickAnswer(rows, 50)).toBe('a1');
    expect(pickAnswer(rows, -1000)).toBe('a1');
    expect(pickAnswer([{ id: 'q', assistant: false, top: 0 }], 10)).toBeNull();
  });

  it('is followed only while a pane watches', () => {
    expect(useAnswerInView.getState().watchers).toBe(0);
    const stop = watchAnswer();
    const stop2 = watchAnswer();
    expect(useAnswerInView.getState().watchers).toBe(2);
    stop();
    stop2();
    stop2();
    expect(useAnswerInView.getState().watchers).toBe(0);
  });

  it('lists the citations and the steps of an answer', () => {
    const m = {
      id: 'a',
      parts: [
        {
          type: 'citation_ref',
          marker: 2,
          chunk_id: 'c',
          source_id: 's2',
          char_start: 0,
          char_end: 4,
          quote: 'two',
          source_title: 'Two',
        },
        {
          type: 'citation_ref',
          marker: 1,
          chunk_id: 'c',
          source_id: 's1',
          char_start: 0,
          char_end: 4,
          quote: 'one',
        },
        { type: 'tool_call', call_id: 't1', tool: 'read_file', args: { path: 'a.ts' } },
        { type: 'tool_result', call_id: 't1', ok: true, result: 'x' },
        { type: 'tool_call', call_id: 't2', tool: 'run_command', args: { command: 'ls' } },
      ],
    } as never;
    expect(citationsOf(m).map((c) => [c.marker, c.title])).toEqual([
      [1, 'A source'],
      [2, 'Two'],
    ]);
    const steps = stepsOf(m);
    expect(steps.map((s) => s.state)).toEqual(['ok', 'running']);
    expect(steps.every((s) => s.line.length > 0)).toBe(true);
  });
});
