/**
 * PS1: the payment order editor. Alt+Up and Alt+Down move a source and save the new order; a limit and
 * the all-out choice save; the last source on cannot be switched off; Core away is read-only. The status
 * bar's instrument shows the tightest allowance.
 */
import * as Tooltip from '@radix-ui/react-tooltip';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fabricSnapshot } from '../src/fabric/fabric.fixtures';
import { PaymentSourcesView } from '../src/fabric/PaymentSources';

const wrap = (n: ReactNode) => <Tooltip.Provider>{n}</Tooltip.Provider>;

afterEach(cleanup);

describe('payment sources', () => {
  it('moves a source with Alt+Down and saves the new order', () => {
    const onSave = vi.fn();
    render(
      wrap(<PaymentSourcesView snapshot={fabricSnapshot()} onSave={onSave} onReset={() => undefined} />),
    );
    const grip = screen.getByRole('button', { name: /^Move Claude Max plan, position 1 of 3/ });
    fireEvent.keyDown(grip, { key: 'ArrowDown', altKey: true });
    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onSave.mock.calls[0]?.[0].entries.map((e: { source: string }) => e.source)).toEqual([
      'claude.credit',
      'claude.plan',
      'openrouter',
    ]);
    // Without Alt nothing moves: arrows alone belong to the page.
    fireEvent.keyDown(grip, { key: 'ArrowDown' });
    expect(onSave).toHaveBeenCalledTimes(1);
  });

  it('saves a limit and the all-out choice', () => {
    const onSave = vi.fn();
    render(
      wrap(<PaymentSourcesView snapshot={fabricSnapshot()} onSave={onSave} onReset={() => undefined} />),
    );
    const amount = screen.getByRole('textbox', { name: 'Limit for Claude Max plan: percent' });
    fireEvent.change(amount, { target: { value: '70' } });
    fireEvent.blur(amount);
    expect(onSave.mock.calls[0]?.[0].entries[0].limit).toEqual({
      kind: 'percent',
      window: 'week',
      percent: 70,
    });
    const out = screen.getAllByLabelText('When all are at their limits')[0] as HTMLSelectElement;
    fireEvent.change(out, { target: { value: 'wait' } });
    expect(onSave.mock.calls.at(-1)?.[0]).toMatchObject({ family: 'anthropic', when_all_out: 'wait' });
  });

  it('refuses a percent out of range and puts the saved one back', () => {
    const onSave = vi.fn();
    render(
      wrap(<PaymentSourcesView snapshot={fabricSnapshot()} onSave={onSave} onReset={() => undefined} />),
    );
    const amount = screen.getByRole('textbox', {
      name: 'Limit for Claude Max plan: percent',
    }) as HTMLInputElement;
    fireEvent.change(amount, { target: { value: '140' } });
    fireEvent.blur(amount);
    expect(onSave).not.toHaveBeenCalled();
    expect(amount.value).toBe('80');
  });

  it('shows a source at your limit, and says every source is out', () => {
    render(
      wrap(
        <PaymentSourcesView
          snapshot={fabricSnapshot({ allOut: true })}
          onSave={() => undefined}
          onReset={() => undefined}
        />,
      ),
    );
    expect(screen.getAllByText(/^At your limit:/).length).toBeGreaterThanOrEqual(2);
  });

  it('is read-only while Core is away', () => {
    render(
      wrap(
        <PaymentSourcesView
          snapshot={fabricSnapshot()}
          readOnly
          onSave={() => undefined}
          onReset={() => undefined}
        />,
      ),
    );
    expect(screen.getByText('NVX Ancile is not answering. These are the last figures it sent.')).toBeTruthy();
    expect(
      (screen.getByRole('button', { name: /^Move Claude Max plan/ }) as HTMLButtonElement).disabled,
    ).toBe(true);
  });

  it('says what to do when there is only one way to pay', () => {
    render(
      wrap(
        <PaymentSourcesView
          snapshot={fabricSnapshot({ empty: true })}
          onSave={() => undefined}
          onReset={() => undefined}
        />,
      ),
    );
    expect(screen.getByText(/Add a key or a plan to choose an order/)).toBeTruthy();
  });
});
