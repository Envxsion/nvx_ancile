/**
 * EH1c: the native adapters on the existing cards. The Codex card shows the allowance Codex itself reported, with
 * NVX Ancile's count beside it said to be Ancile's own; an engine that reports nothing keeps the count and says
 * the maker does not report one. A plan card whose maker's reply could not be read says so on hover, and adds
 * no visible words.
 */
import type { EngineCard } from '@nvx/contracts';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { EngineUseLine } from '../src/engines/EngineCards';
import { PlanCardView } from '../src/fabric/PlanCards';
import { planCard } from '../src/fabric/plans.fixtures';

afterEach(cleanup);

const codex: EngineCard = {
  id: 'codex',
  name: 'Codex',
  maker: 'OpenAI',
  transport: 'native',
  version_pin: '0.167.0',
  installed: true,
  installed_version: '0.167.0',
  requires_node: '>=16',
  install: {
    method: 'npm',
    package: '@openai/codex',
    command: ['codex', 'app-server'],
    docs_url: 'https://learn.chatgpt.com/docs/app-server',
    integrity_checked: true,
  },
  sign_in: 'signed_in',
  terms: {
    verdict: 'unclear',
    words: 'Build Codex into your own internal tools and workflows.',
    source_url: 'https://learn.chatgpt.com/docs/codex-sdk',
    accepted: true,
  },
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
  usage: { turns_5h: 3, turns_7d: 9 },
  allowance: {
    windows: [
      { label: '5 hours', used_percent: 33, resets_at: null },
      { label: 'the week', used_percent: 12, resets_at: null },
    ],
    at: '2026-11-09T01:00:00.000Z',
  },
};

describe('the engine card’s use line', () => {
  it('shows the maker’s own figures, and the count beside them without saying the maker reports nothing', () => {
    render(<EngineUseLine card={codex} />);
    const reported = screen.getByText('33% of 5 hours used · 12% of the week used');
    expect(reported.getAttribute('title')).toBe('Codex reported this itself.');
    const count = screen.getByText(/3 turns in 5 hours, 9 this week through NVX Ancile/);
    expect(count.getAttribute('title')).toBe('NVX Ancile’s own count of the turns it sent.');
  });

  it('an engine that reports nothing keeps NVX Ancile’s count, said as such', () => {
    render(<EngineUseLine card={{ ...codex, allowance: null }} />);
    expect(screen.getByText(/3 turns in 5 hours/).getAttribute('title')).toContain(
      'OpenAI does not report its plan’s allowance',
    );
  });
});

describe('the plan card’s report note', () => {
  it('says on hover why the line is NVX Ancile’s count, and adds no visible words', () => {
    const note = 'MiniMax’s own report could not be read, so this is NVX Ancile’s count.';
    const a = { onConfirm: vi.fn(), onSignIn: vi.fn(), onCheck: vi.fn() };
    const base = planCard('counted');
    const { container } = render(<PlanCardView card={{ ...base, report_note: note }} actions={a} />);
    const line = container.querySelector('.plan-card__line') as HTMLElement;
    expect(line.getAttribute('title')).toContain(note);
    expect(container.textContent).not.toContain(note);
  });

  it('has no note when there is nothing to say', () => {
    const a = { onConfirm: vi.fn(), onSignIn: vi.fn(), onCheck: vi.fn() };
    const { container } = render(<PlanCardView card={planCard('connected')} actions={a} />);
    expect((container.querySelector('.plan-card__line') as HTMLElement).getAttribute('title')).toBeNull();
  });
});
