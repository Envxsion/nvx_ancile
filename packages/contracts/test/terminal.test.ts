/**
 * The terminal's shapes: what the stream can carry, what a list says, and the limits Core and the
 * Cockpit both read (the ring, the batch, the question's patience).
 */
import { describe, expect, it } from 'vitest';
import {
  OpenTerminalBody,
  TERMINAL_ASK_TTL_MS,
  TERMINAL_INPUT_BATCH_MS,
  TERMINAL_INPUT_MAX_BYTES,
  TERMINAL_SCROLLBACK_LINES,
  TerminalAskAnswer,
  TerminalEvent,
  TerminalInfo,
  TerminalInputBody,
  TerminalList,
  TerminalResizeBody,
} from '../src/terminal';

const info = {
  id: 'term_1',
  kind: 'shell',
  title: 'Your shell',
  cwd: '/work',
  read_only: false,
  run_id: null,
  state: 'running',
  exit_code: null,
  failure: null,
  running: null,
  asks: [],
  seq: 0,
  created_at: '2026-11-06T00:00:00.000Z',
};

describe('terminal contracts', () => {
  it('keeps the numbers the brief decided', () => {
    expect(TERMINAL_SCROLLBACK_LINES).toBe(100_000);
    expect(TERMINAL_INPUT_BATCH_MS).toBe(16);
    expect(TERMINAL_INPUT_MAX_BYTES).toBe(64 * 1024);
    expect(TERMINAL_ASK_TTL_MS).toBe(5 * 60_000);
  });

  it('reads every event the stream can carry, and refuses one it does not know', () => {
    const ok = [
      { seq: 1, type: 'output', data: 'aGk=' },
      { seq: 2, type: 'exit', code: 0 },
      { seq: 3, type: 'live' },
      { seq: 4, type: 'reset', lost: true },
      { seq: 5, type: 'ask_done', id: 'ask_1', outcome: 'denied' },
      {
        seq: 6,
        type: 'ask',
        ask: {
          id: 'ask_1',
          agent: 'Haiku',
          run_id: null,
          text: 'ls',
          created_at: '2026-11-06T00:00:00.000Z',
        },
      },
    ];
    for (const e of ok) expect(TerminalEvent.safeParse(e).success, JSON.stringify(e)).toBe(true);
    expect(TerminalEvent.safeParse({ seq: 1, type: 'remember' }).success).toBe(false);
    expect(TerminalEvent.safeParse({ seq: 1, type: 'ask_done', id: 'a', outcome: 'always' }).success).toBe(
      false,
    );
  });

  it('a list carries the helper state; an agent tab is read-only by its own field', () => {
    expect(
      TerminalList.safeParse({
        items: [info],
        helper: { state: 'missing', hint: 'cargo build -p ancile-pty' },
      }).success,
    ).toBe(true);
    expect(TerminalInfo.safeParse({ ...info, kind: 'agent', read_only: true, run_id: 'run_1' }).success).toBe(
      true,
    );
    expect(TerminalInfo.safeParse({ ...info, failure: 'folder_missing' }).success).toBe(true);
    expect(TerminalInfo.safeParse({ ...info, failure: 'because' }).success).toBe(false);
  });

  it('the answer to a question is Allow or Deny, and there is no remember', () => {
    expect(TerminalAskAnswer.safeParse({ answer: 'allow' }).success).toBe(true);
    expect(TerminalAskAnswer.safeParse({ answer: 'deny' }).success).toBe(true);
    expect(TerminalAskAnswer.safeParse({ answer: 'always' }).success).toBe(false);
    expect(TerminalAskAnswer.safeParse({ answer: 'allow', remember: true }).data).toEqual({
      answer: 'allow',
    });
  });

  it('bodies are bounded', () => {
    expect(OpenTerminalBody.safeParse({}).success).toBe(true);
    expect(OpenTerminalBody.safeParse({ cols: 0 }).success).toBe(false);
    expect(TerminalInputBody.safeParse({ data: '' }).success).toBe(false);
    expect(TerminalResizeBody.safeParse({ cols: 80, rows: 24 }).success).toBe(true);
    expect(TerminalResizeBody.safeParse({ cols: 5000, rows: 24 }).success).toBe(false);
  });
});
