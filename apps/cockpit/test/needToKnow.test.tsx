/**
 * SC34: the need-to-know ask and trim cards, the approval card's "why" from a rule, the run record's taint line,
 * and the automation dialog's reading of a harm refusal. The cards show kinds of detail, never the text.
 */
import type { Approval, NeedToKnowInfo } from '@nvx/contracts';
import { QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/app/protected', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/app/protected')>();
  return { ...real, useVisibilityCheck: () => true };
});
vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => vi.fn(),
  Link: ({ children }: { children: ReactNode }) => <a href="#link">{children}</a>,
}));
vi.mock('../src/lib/api', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/lib/api')>();
  return {
    ...real,
    api: { get: vi.fn().mockResolvedValue([]), post: vi.fn(), put: vi.fn(), patch: vi.fn(), del: vi.fn() },
  };
});

import { taintWords } from '../src/activity/runs/RunRecord';
import { ApprovalDialog } from '../src/approvals/ApprovalDialog';
import { ApiCallError, api } from '../src/lib/api';
import { toPendingApproval } from '../src/lib/mappers';
import { queryClient } from '../src/lib/query';
import { harmOf } from '../src/ops/AutomationDialog';
import { NeedToKnowAsk, NeedToKnowTrim, trimSummary } from '../src/safety/NeedToKnowCard';
import { useUi } from '../src/state/ui';

const info = (over: Partial<NeedToKnowInfo> = {}): NeedToKnowInfo => ({
  verdict: 'ask',
  boundary: 'outside',
  kinds: ['identifiers', 'exact_figures'],
  unsure: [],
  rung: 'model',
  purpose: 'Tell the supplier the invoice is paid',
  destination: 'an email',
  ...over,
});

const wire = (over: Partial<Approval> = {}): Approval => ({
  id: 'apr_1',
  run_id: 'run_1',
  thread_id: 'thr_1',
  tool: 'mailer__send_message',
  action: 'mcp.mailer.send_message',
  resource: 'mcp:mailer/send_message',
  tier: 'critical',
  args_preview: 'to: supplier@example.test',
  suggestions: [],
  status: 'pending',
  created_at: '2026-11-07T00:00:00Z',
  expires_at: null,
  ...over,
});

const wrap = (ui: ReactNode) => render(<QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>);

beforeEach(() => {
  queryClient.clear();
  vi.mocked(api.post).mockReset();
  useUi.setState({ approvalOpen: true, approvalFocus: 'apr_1', demo: false });
});

describe('the ask section', () => {
  it('names the kinds, where it is going and what it is for', () => {
    render(<NeedToKnowAsk info={info({ unsure: ['exact_figures'] })} />);
    expect(screen.getByText('account, record or reference numbers and hashes')).toBeInTheDocument();
    expect(screen.getByText('exact figures')).toBeInTheDocument();
    expect(screen.getByText('not sure')).toBeInTheDocument();
    expect(screen.getByText('an email')).toBeInTheDocument();
    expect(screen.getByText('Tell the supplier the invoice is paid')).toBeInTheDocument();
  });

  it('with no purpose, asks for one and saves it for the run', async () => {
    vi.mocked(api.post).mockResolvedValue({ run_id: 'run_1', purpose: 'x' });
    render(<NeedToKnowAsk info={info({ purpose: null, rung: 'no_purpose' })} runId="run_1" />);
    const save = screen.getByRole('button', { name: 'Save the purpose' });
    expect(save).toBeDisabled();
    fireEvent.change(screen.getByLabelText('What is it for?'), { target: { value: 'Confirm the order' } });
    fireEvent.click(save);
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent(/Saved/));
    expect(api.post).toHaveBeenCalledWith('/safety/purpose', {
      run_id: 'run_1',
      purpose: 'Confirm the order',
    });
  });

  it('says when the save did not reach Core', async () => {
    vi.mocked(api.post).mockRejectedValue(new Error('offline'));
    render(<NeedToKnowAsk info={info({ purpose: null, rung: 'no_purpose' })} runId="run_1" />);
    fireEvent.change(screen.getByLabelText('What is it for?'), { target: { value: 'Confirm the order' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save the purpose' }));
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(/did not reach Core/));
  });

  it('shows in the approval card, with the rule’s own reason as the lede', async () => {
    const pending = toPendingApproval(
      wire({
        why: { rule: 'ntk.ask', text: 'It carries exact figures from a Sensitive notebook.' },
        need_to_know: info(),
      }),
    );
    expect(pending).toMatchObject({
      rule: 'ntk.ask',
      needToKnow: { kinds: ['identifiers', 'exact_figures'] },
    });
    expect(pending.reason).toMatch(/It carries exact figures from a Sensitive notebook\.$/);
    wrap(<ApprovalDialog approval={pending} />);
    expect(
      await screen.findByRole('region', { name: 'What the need-to-know check found' }),
    ).toBeInTheDocument();
  });

  it('a plain approval has no section and keeps its usual words', () => {
    const pending = toPendingApproval(wire());
    expect(pending).not.toHaveProperty('needToKnow');
    expect(pending.reason).toMatch(/asks every time/);
  });
});

describe('the trim line', () => {
  it('names what was taken out, never the text', () => {
    const { container } = render(<NeedToKnowTrim info={info({ verdict: 'trim', kinds: ['names'] })} />);
    expect(screen.getByText('names of people and organisations')).toBeInTheDocument();
    expect(container.textContent).toMatch(/Only the rewritten text goes/);
    expect(trimSummary(info({ kinds: ['timings'] }))).toBe('Trimmed before it left: exact dates and times');
  });
});

describe('the automation dialog reads the harm check', () => {
  const err = (code: string, context: Record<string, unknown> = {}) =>
    new ApiCallError(422, {
      error: { code, title: 'T', hint: 'H', trace_id: 't', retryable: false, context },
    } as never);

  it('knows a refusal and an ask, and nothing else', () => {
    expect(harmOf(err('safety.harm_intent'))).toMatchObject({
      code: 'safety.harm_intent',
      purposeGiven: false,
    });
    expect(harmOf(err('safety.harm_intent_ask', { purpose_given: true }))).toMatchObject({
      code: 'safety.harm_intent_ask',
      purposeGiven: true,
    });
    expect(harmOf(err('automation.bad_schedule'))).toBeNull();
    expect(harmOf(new Error('x'))).toBeNull();
  });
});

describe('the run record', () => {
  it('says what outside content the run read', () => {
    expect(taintWords(['web', 'mail'])).toBe('A web page and mail or chat');
    expect(taintWords(['tool'])).toBe("A tool server's output");
  });
});
