/**
 * BG1: the caps panel shows each allowance and cap against its use, puts an ask waiting on you in front with its
 * three answers, saves a changed margin, a new cap and a removed one through one callback, and says in words when
 * Core is away.
 */
import { TooltipProvider } from '@nvx/aperture';
import type { BudgetStatus } from '@nvx/contracts';
import { fireEvent, render as plain, screen } from '@testing-library/react';
import type { ReactElement } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { BudgetView } from '../src/fabric/Budget';

const cap = {
  id: 'cap_openai',
  scope: 'provider' as const,
  key: 'openai',
  per: 'day' as const,
  usd: 5,
  at_cap: 'ask' as const,
};

const base = (over: Partial<BudgetStatus> = {}): BudgetStatus => ({
  settings: { caps: [cap], margins: {} },
  caps: [
    {
      cap,
      used_usd: 5.2,
      share: 1.04,
      state: 'at',
      resets_at: '2026-11-14T13:00:00.000Z',
      words: '$5.20 of $5.00 today',
      allowed_until: null,
    },
  ],
  allowances: [
    {
      id: 'cloudflare_neurons',
      label: 'Cloudflare Workers AI',
      unit: 'neurons',
      used: 9_960,
      limit: 10_000,
      ceiling: 9_950,
      state: 'at_margin',
      resets_at: '2026-11-14T13:00:00.000Z',
      reset_rule: '00:00 UTC',
      from: 'ancile_count',
      may_be_lower: true,
      source: 'x',
    },
  ],
  decision_caps: [],
  asks: [],
  switches: [],
  at: '2026-11-14T03:00:00.000Z',
  ...over,
});

const render = (ui: ReactElement) => plain(<TooltipProvider>{ui}</TooltipProvider>);

describe('the caps panel', () => {
  it('shows the allowance and the cap against their use, in words', () => {
    render(<BudgetView state="ready" data={base()} />);
    expect(screen.getByText(/9,960 of 10,000 neurons today/)).toBeTruthy();
    expect(screen.getByText(/At your margin: the next route answers/)).toBeTruthy();
    expect(screen.getByText(/At the cap: \$5\.20 of \$5\.00 today/)).toBeTruthy();
  });

  it('puts an ask first, with three answers that each name the cap', () => {
    const onAnswer = vi.fn();
    render(
      <BudgetView
        state="ready"
        onAnswer={onAnswer}
        data={base({
          asks: [
            { cap_id: 'cap_openai', words: '$5.00 a day for openai is reached', model: 'GPT-5.5', at: 'x' },
          ],
        })}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Allow one more turn' }));
    fireEvent.click(screen.getByRole('button', { name: 'Allow until it resets' }));
    fireEvent.click(screen.getByRole('button', { name: 'Keep the cap' }));
    expect(onAnswer.mock.calls.map((c) => c[0])).toEqual([
      { cap_id: 'cap_openai', for: 'turn' },
      { cap_id: 'cap_openai', for: 'period' },
      { cap_id: 'cap_openai', for: 'keep' },
    ]);
  });

  it('keeps the margin inside the provider’s limit, saves a new one, and removes a cap', () => {
    const onSave = vi.fn();
    render(<BudgetView state="ready" data={base()} onSave={onSave} />);
    const margin = screen.getByLabelText('Move on at') as HTMLInputElement;
    fireEvent.change(margin, { target: { value: '12000' } });
    expect((screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(margin, { target: { value: '9000' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(onSave).toHaveBeenLastCalledWith({ margins: { cloudflare_neurons: 9000 } });
    fireEvent.click(screen.getByRole('button', { name: 'Remove cap' }));
    expect(onSave).toHaveBeenLastCalledWith({ caps: [] });
  });

  it('adds a cap only once it has a target and an amount', () => {
    const onSave = vi.fn();
    render(
      <BudgetView
        state="ready"
        data={base({ caps: [], settings: { caps: [], margins: {} } })}
        onSave={onSave}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Add a cap' }));
    const add = screen.getByRole('button', { name: /^Add cap/ }) as HTMLButtonElement;
    expect(add.disabled).toBe(true);
    fireEvent.change(screen.getByPlaceholderText('openai'), { target: { value: 'openai' } });
    fireEvent.change(screen.getByPlaceholderText('Dollars'), { target: { value: '3' } });
    fireEvent.click(screen.getByRole('button', { name: /^Add cap/ }));
    const saved = onSave.mock.calls[0]?.[0] as {
      caps: { key: string; usd: number; per: string; at_cap: string }[];
    };
    expect(saved.caps[0]).toMatchObject({ key: 'openai', usd: 3, per: 'day', at_cap: 'switch' });
  });

  it('says in words when Core is away, and offers to try again', () => {
    const onRetry = vi.fn();
    render(<BudgetView state="offline" onRetry={onRetry} />);
    expect(screen.getByRole('alert').textContent).toMatch(/Core did not answer/);
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(onRetry).toHaveBeenCalled();
  });
});
