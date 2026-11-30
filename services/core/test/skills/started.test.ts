/**
 * M13a item 3 (who may write): "work you started" is read from what the conductor really keeps about a turn, the
 * checkpoint's input, built here by the conductor's own `initialCheckpoint` rather than by hand.
 */
import { describe, expect, it } from 'vitest';
import { initialCheckpoint, type TurnInput } from '../../src/conductor/pipeline';
import { startedByYou } from '../../src/wiring/m13a';

const input = (over: Partial<TurnInput> = {}): TurnInput => ({
  threadId: 'thr_1',
  workspaceId: 'wsp_1',
  notebookId: 'nb_1',
  userMessageId: 'msg_u',
  assistantMessageId: 'msg_a',
  explicitModel: null,
  modelFrom: null,
  taskClass: 'chat.default',
  ...over,
});

describe('which runs are yours', () => {
  it('a turn you typed is yours', () => {
    const cp = initialCheckpoint(input({ typedByPerson: true }));
    expect(startedByYou({ kind: 'chat_turn', checkpoint: cp })).toBe(true);
  });

  it('a turn an automation started is not, even if it says it was typed', () => {
    expect(
      startedByYou({ kind: 'chat_turn', checkpoint: initialCheckpoint(input({ automation: true })) }),
    ).toBe(false);
    expect(
      startedByYou({
        kind: 'chat_turn',
        checkpoint: initialCheckpoint(input({ automation: true, typedByPerson: true })),
      }),
    ).toBe(false);
  });

  it('a turn nobody typed (Beam, a flow test, a comment sent to an agent) is not', () => {
    expect(startedByYou({ kind: 'chat_turn', checkpoint: initialCheckpoint(input()) })).toBe(false);
  });

  it('a Coding lab run is yours, and a run with no checkpoint is not', () => {
    expect(startedByYou({ kind: 'agent', checkpoint: { v: 1, prompt: 'x' } })).toBe(true);
    expect(startedByYou({ kind: 'chat_turn' })).toBe(false);
    expect(startedByYou({ kind: 'chat_turn', checkpoint: null })).toBe(false);
  });
});
