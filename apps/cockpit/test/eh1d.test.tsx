/**
 * EH1d: what the cards and the receipt add. Codex's card says NVX Ancile decides, counts its own rules and hooks
 * (names on hover only), says where it keeps its threads and lists its models billed to the plan; a fallback says
 * so on the card's line; a device sign-in shows the page and the code; the model menu lists an engine's own models
 * apart from the engine, billed to the plan and never as money; the receipt shows premium requests and how the
 * asks were decided.
 */
import type { EngineCard } from '@nvx/contracts';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { modelGroups } from '../src/engines/api';
import { remoteCockpit } from '../src/engines/cards';
import { EngineCardView, engineModelWords, ownRulesWords } from '../src/engines/EngineCards';
import { engineAskLines } from '../src/receipt/engineAsks';

afterEach(cleanup);

const NOOP = {
  onInstall: () => undefined,
  onSignIn: () => undefined,
  onCheck: () => undefined,
  onAccept: () => undefined,
};

const codex: EngineCard = {
  id: 'codex',
  name: 'Codex',
  maker: 'OpenAI',
  transport: 'native',
  version_pin: '0.167.0',
  installed: true,
  installed_version: '0.167.0',
  requires_node: null,
  install: {
    method: 'npm',
    package: '@openai/codex',
    command: ['codex', 'app-server'],
    docs_url: 'https://learn.chatgpt.com/docs/app-server',
    integrity_checked: true,
  },
  sign_in: 'signed_in',
  terms: { verdict: 'unclear', words: null, source_url: null, accepted: true },
  capabilities: {
    permissions: 'ancile_gate_and_engine',
    files_via_ancile: false,
    terminal_via_ancile: false,
    images: false,
    resumes_sessions: true,
    reports_usage: true,
    data_leaves_machine: true,
  },
  state: 'ready',
  reason: null,
  model_id: 'acp/codex',
  guards: {
    decides: 'ancile',
    rules: ['default.rules', 'git.rules'],
    hooks: ['preToolUse (user)'],
    sandbox: 'No sandbox on Windows until Codex sets one up. NVX Ancile still decides every action.',
    stored_in: 'C:\\Users\\you\\.codex (Codex’s own folder: its threads and settings)',
  },
  models: [
    {
      id: 'acp/codex:gpt-5.5-codex',
      name: 'GPT-5.5 Codex',
      billing: { kind: 'plan', payer: 'openai' },
      default: true,
    },
  ],
};

describe('the Codex card', () => {
  it('says Ancile decides, counts its own rules and hooks with the names on hover, and where it keeps its threads', () => {
    render(<EngineCardView card={codex} actions={NOOP} openDetails />);
    expect(screen.getByText('NVX Ancile decides every action it asks about')).toBeTruthy();
    const rules = screen.getByText(/2 allow rule files and 1 hook/);
    expect(rules.getAttribute('title')).toBe('default.rules, git.rules, preToolUse (user)');
    expect(screen.getByText(/No sandbox on Windows/)).toBeTruthy();
    expect(screen.getByText(/Codex’s own folder/)).toBeTruthy();
    expect(
      ownRulesWords({
        ...codex,
        guards: { ...(codex.guards as NonNullable<EngineCard['guards']>), rules: [], hooks: [] },
      }),
    ).toBeNull();
  });

  it('lists its models billed to the plan, never as money', () => {
    const m = (codex.models ?? [])[0] as NonNullable<EngineCard['models']>[number];
    expect(engineModelWords(codex, m)).toBe('GPT-5.5 Codex: billed to your OpenAI plan');
    expect(engineModelWords(codex, m)).not.toMatch(/\$/);
  });

  it('says on its line when a fallback runs', () => {
    render(
      <EngineCardView
        card={{ ...codex, fallback: 'Running through the codex-acp bridge.' }}
        actions={NOOP}
      />,
    );
    expect(screen.getByText('Running through the codex-acp bridge.')).toBeTruthy();
  });

  it('a device sign-in shows the page and the one-time code', () => {
    render(
      <EngineCardView
        card={{
          ...codex,
          sign_in: 'signed_out',
          state: 'signed_out',
          reason: 'Codex says it is not signed in.',
        }}
        actions={NOOP}
        signIn={{
          status: 'device_code',
          command: null,
          url: 'https://auth.openai.com/codex/device',
          code: 'ABCD-1234',
          note: 'Open the page on any device and enter the code.',
        }}
      />,
    );
    expect(screen.getByText('ABCD-1234')).toBeTruthy();
    const link = screen.getByRole('link', { name: 'Open the sign-in page' });
    expect(link.getAttribute('href')).toBe('https://auth.openai.com/codex/device');
    expect(link.getAttribute('rel')).toContain('noopener');
  });
});

describe('signing in from another computer', () => {
  it('asks for a code on any device when the Cockpit is not on Core’s own machine', () => {
    expect(remoteCockpit('localhost')).toBe(false);
    expect(remoteCockpit('127.0.0.1')).toBe(false);
    expect(remoteCockpit('[::1]')).toBe(false);
    expect(remoteCockpit('ancile.home.lan')).toBe(true);
  });
});

describe('the model menu', () => {
  it('lists an engine’s own models apart from the engine, each billed to its plan', () => {
    const groups = modelGroups({ models: [], cards: [codex], currentId: null } as never);
    const engines = groups.find((g) => g.kind === 'engine')?.items ?? [];
    expect(engines.map((e) => e.id)).toEqual(['acp/codex', 'acp/codex:gpt-5.5-codex']);
    expect(engines[1]?.name).toBe('Codex · GPT-5.5 Codex');
    expect(engines[1]?.badgeTitle).toMatch(/^Billed to your OpenAI plan/);
  });
});

describe('the receipt', () => {
  it('shows premium requests and how the asks were decided', () => {
    expect(
      engineAskLines({
        engine: { premium_requests: 2.5, multiplier: 1.5, decisions: { asks: 12, model: 1, person: 2 } },
      }),
    ).toEqual([
      '2.5 premium requests of the plan (×1.5 a call)',
      'NVX Ancile decided 12 of its asks: 9 by rule, 1 by a model, 2 by you',
    ]);
    expect(engineAskLines({})).toEqual([]);
  });
});
