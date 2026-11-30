/**
 * PV2a: the plan cards. Terms first: a plan asks you to confirm with the maker's words, link and checked
 * date; an unclear verdict asks twice; an off-by-default one says the risk before Use anyway. A signed-out
 * plan offers Sign in through its own tool; a figure that is NVX Ancile's own count says so on hover; a
 * plan not allowed offers nothing. Receipts name a plan an engine carries by its maker, never Claude.
 */
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PlanCardView } from '../src/fabric/PlanCards';
import { planCard } from '../src/fabric/plans.fixtures';
import { billingWords } from '../src/models/billing';

afterEach(cleanup);

const actions = () => ({ onConfirm: vi.fn(), onSignIn: vi.fn(), onCheck: vi.fn() });

describe('plan cards', () => {
  it('asks you to confirm with the maker’s words, the link and the day they were checked', () => {
    const a = actions();
    render(<PlanCardView card={planCard('connecting')} actions={a} />);
    expect(screen.getByText('Not connected')).toBeTruthy();
    expect(screen.getByText(/Kimi Code subscriptions are for personal interactive use only/)).toBeTruthy();
    const link = screen.getByRole('link', { name: 'Moonshot AI’s page' });
    expect(link.getAttribute('href')).toBe(
      'https://www.kimi.com/code/docs/en/kimi-code/community-guidelines.html',
    );
    expect(screen.getByText(/checked 25 Oct 2026/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Confirm and connect' }));
    expect(a.onConfirm).toHaveBeenCalledTimes(1);
  });

  it('asks twice for an unclear verdict', () => {
    const a = actions();
    render(<PlanCardView card={planCard('unclearConfirm')} actions={a} />);
    expect(screen.queryByRole('button', { name: 'Confirm and connect' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Read and confirm' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm and connect' }));
    expect(a.onConfirm).toHaveBeenCalledTimes(1);
  });

  it('says the risk before Use anyway on a plan that is off by default', () => {
    const a = actions();
    render(<PlanCardView card={planCard('unclear')} actions={a} />);
    expect(screen.getByText('Off by default')).toBeTruthy();
    expect(screen.getByText(/Google bars other apps from using its sign-in/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Use anyway' }));
    fireEvent.click(screen.getByRole('button', { name: 'Use Google AI Pro anyway' }));
    expect(a.onConfirm).toHaveBeenCalledTimes(1);
  });

  it('offers nothing for a plan its maker does not allow in other apps', () => {
    render(<PlanCardView card={planCard('notAllowed')} actions={actions()} />);
    expect(screen.getAllByText('Not allowed in other apps').length).toBeGreaterThan(0);
    expect(screen.queryByRole('button', { name: /Confirm|Use anyway|Sign in/ })).toBeNull();
  });

  it('offers Sign in through its own tool when signed out', () => {
    const a = actions();
    render(<PlanCardView card={planCard('signedOut')} actions={a} />);
    expect(screen.getByText('Signed out of Kimi Code')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(a.onSignIn).toHaveBeenCalledTimes(1);
  });

  it('says on hover when a figure is NVX Ancile’s own count, and shows the line waiting', () => {
    render(<PlanCardView card={planCard('queued')} actions={actions()} />);
    const line = screen.getByText('Used through NVX Ancile: 3 turns in 5 hours');
    expect(line.getAttribute('title')).toMatch(/NVX Ancile’s own count of the turns it sent/);
    expect(screen.getByText(/2 waiting in line: it allows one request at a time/)).toBeTruthy();
  });

  it('greys a figure waiting for the maker’s next report', () => {
    render(<PlanCardView card={planCard('waiting')} actions={actions()} />);
    const line = screen.getByText("Waiting for ChatGPT's next report");
    expect(line.getAttribute('data-grey')).toBe('true');
  });

  it('keeps the terms, limits and peak hours behind one disclosure', () => {
    render(<PlanCardView card={planCard('needsTool')} actions={actions()} />);
    expect(screen.getByText('Terms and limits')).toBeTruthy();
    expect(screen.getByText('Pro: 12,000 credits per 5 hours')).toBeTruthy();
    expect(screen.getByText('Peak hours: weekdays, 2:00 pm to 6:00 pm (UTC+8)')).toBeTruthy();
    expect(screen.getByText(/Interactive use only: schedules and automations never use it/)).toBeTruthy();
  });
});

describe('receipts', () => {
  it('name the plan an engine carries by its maker, and Claude’s by Claude', () => {
    expect(billingWords({ kind: 'plan', payer: 'max' })).toBe('Your Claude Max plan');
    expect(billingWords({ kind: 'plan', payer: 'github' })).not.toMatch(/Claude/);
    expect(billingWords({ kind: 'plan', payer: 'github' })).toMatch(/^Your .+ plan$/);
    expect(billingWords({ kind: 'key', payer: 'openai' })).toMatch(/pay per use$/);
  });
});
