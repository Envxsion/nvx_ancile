/**
 * EH1b's shapes: a sign-in running in a terminal tab, the card's usage and allowance, the hand-over on an answer,
 * the thread's saved engine session, and what a terminal tab says about its program and its commands.
 */
import { describe, expect, it } from 'vitest';
import {
  AcpSessionBinding,
  EngineCard,
  EngineHandover,
  EngineSignInResult,
  EngineSignInSession,
  TerminalEvent,
  TerminalInfo,
  ThreadSettings,
} from '../src/index';

const session = {
  terminal_id: 'term_1',
  command: 'copilot',
  started_at: '2026-11-07T00:00:00.000Z',
  state: 'running',
  exit_code: null,
  ended_at: null,
} as const;

describe('EH1b engine shapes', () => {
  it('a sign-in in the terminal says where it stands', () => {
    expect(EngineSignInSession.parse(session)).toEqual(session);
    expect(EngineSignInSession.safeParse({ ...session, state: 'maybe' }).success).toBe(false);
    expect(
      EngineSignInResult.parse({
        status: 'in_terminal',
        command: 'copilot',
        note: 'n',
        terminal_id: 'term_1',
      }),
    ).toMatchObject({ status: 'in_terminal' });
  });

  it('a card from an older Core still reads (every new field is optional)', () => {
    const old = {
      id: 'deepseek',
      name: 'DeepSeek Harness',
      maker: 'DeepSeek',
      transport: 'acp',
      version_pin: '0.2.2-rc.1',
      installed: false,
      installed_version: null,
      requires_node: null,
      install: { method: 'npm', package: 'p', command: ['dsh'], docs_url: 'u', integrity_checked: true },
      sign_in: 'unknown',
      terms: { verdict: 'allowed', words: null, source_url: null, accepted: false },
      capabilities: {
        permissions: 'ancile_gate',
        files_via_ancile: true,
        terminal_via_ancile: true,
        images: false,
        resumes_sessions: false,
        reports_usage: false,
        data_leaves_machine: true,
      },
      state: 'not_installed',
      reason: null,
      model_id: 'acp/deepseek',
    };
    expect(EngineCard.safeParse(old).success).toBe(true);
    expect(
      EngineCard.safeParse({
        ...old,
        signing_in: session,
        usage: { turns_5h: 2, turns_7d: 9 },
        allowance: { windows: [{ label: '5 hours', used_percent: 40, resets_at: null }], at: 'now' },
      }).success,
    ).toBe(true);
  });

  it('a hand-over says what it carried and that questions are asked again', () => {
    expect(
      EngineHandover.parse({
        from: 'openai/gpt-5',
        from_name: 'GPT-5',
        turns: 3,
        sources: 2,
        summary: 'paragraph',
        asks_again: true,
      }).asks_again,
    ).toBe(true);
    expect(
      EngineHandover.safeParse({
        from: 'x',
        from_name: 'x',
        turns: 0,
        sources: 0,
        summary: null,
        asks_again: false,
      }).success,
    ).toBe(false);
  });

  it('a thread keeps the engine session it last used', () => {
    const b = { engine_id: 'gemini', session_id: 's1', cwd: '/p', last_message_id: 'msg_1' };
    expect(AcpSessionBinding.parse(b)).toEqual(b);
    expect(ThreadSettings.parse({ acp_session: b }).acp_session).toEqual(b);
  });
});

describe('EH1b terminal shapes', () => {
  it('a sign-in tab is a kind of its own', () => {
    expect(
      TerminalInfo.safeParse({
        id: 't',
        kind: 'signin',
        title: 'Sign in to Cursor CLI',
        cwd: null,
        read_only: false,
        run_id: null,
        state: 'running',
        exit_code: null,
        failure: null,
        running: null,
        asks: [],
        seq: 0,
        created_at: 'now',
        agent: null,
        commands: { started: 0, last_end: null },
        engine_id: 'cursor',
      }).success,
    ).toBe(true);
  });

  it('the stream carries a program’s state and numbered commands, never their words', () => {
    expect(
      TerminalEvent.parse({
        seq: 3,
        type: 'agent',
        agent: {
          state: 'blocked',
          kind: 'permission',
          progress: null,
          app: 'codex',
          message: 'Allow?',
          since: 'now',
        },
      }),
    ).toMatchObject({ type: 'agent' });
    expect(TerminalEvent.parse({ seq: 4, type: 'agent', agent: null })).toMatchObject({ agent: null });
    expect(
      TerminalEvent.parse({ seq: 5, type: 'command', phase: 'ended', n: 2, exit_code: 1, duration_ms: 40 }),
    ).toMatchObject({ n: 2 });
    expect(
      TerminalEvent.safeParse({
        seq: 6,
        type: 'agent',
        agent: { state: 'hacked', kind: null, progress: null, app: null, message: null, since: 'now' },
      }).success,
    ).toBe(false);
  });
});
