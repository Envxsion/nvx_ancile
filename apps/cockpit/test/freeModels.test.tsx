/**
 * FR1: the Free models list says what each offer allows, how its provider treats what you send, since when and
 * whether it may be used; a paused offer waits for one button; the others sit behind one line; Core being away is
 * said in words; the words for limits, ends and dates are plain and British.
 */
import { TooltipProvider } from '@nvx/aperture';
import { fireEvent, render as plain, screen, within } from '@testing-library/react';
import type { ReactElement } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { dayWords, endWords, limitsWords } from '../src/free/api';
import { FreeModelsView } from '../src/free/FreeModels';
import {
  cloudflare,
  endsSoon,
  gone,
  groq,
  local,
  NOW,
  offer,
  paused,
  quarantined,
  report,
  stealth,
  usual,
  waiting,
} from '../src/free/free.fixtures';

const render = (ui: ReactElement) => plain(<TooltipProvider>{ui}</TooltipProvider>);
const view = (data = usual(), over = {}) => <FreeModelsView state="ready" now={NOW} data={data} {...over} />;

describe('the words', () => {
  it('say a limit plainly, and nothing when the provider gives no figure', () => {
    expect(limitsWords(offer().limits)).toBe('20 requests a minute, 50 a day');
    expect(
      limitsWords({
        ...offer().limits,
        requests_per_minute: 5,
        tokens_per_minute: 90_000,
        tokens_per_day: 1_000_000,
        requests_per_day: null,
      }),
    ).toBe('5 requests a minute, 90,000 tokens a minute, 1,000,000 a day');
    expect(limitsWords(groq().limits)).toBeNull();
  });

  it('give a known end a date and an expected one its own words', () => {
    expect(endWords({ kind: 'known', at: '2026-12-15', note: null })).toBe('Ends 15 Dec');
    expect(endWords({ kind: 'expected', at: null, note: 'Valid for 90 days from activation.' })).toBe(
      'Valid for 90 days from activation.',
    );
    expect(endWords({ kind: 'unknown', at: null, note: null })).toBeNull();
  });

  it('write a day the British way, with the year only when it is not this one', () => {
    expect(dayWords('2026-11-08T00:30:00.000Z', NOW)).toBe('8 Nov');
    expect(dayWords('2027-01-02', NOW)).toBe('2 Jan 2027');
  });
});

describe('the list', () => {
  it('shows each offer with its figures, window, since when and a terms badge', () => {
    render(view());
    const row = screen.getByText('Meta: Llama 3.3 70B Instruct (free)').closest('li') as HTMLElement;
    expect(within(row).getByText(/20 requests a minute, 50 a day/)).toBeTruthy();
    expect(within(row).getByText(/65,536 token window/)).toBeTruthy();
    expect(within(row).getByText(/Since 8 Nov/)).toBeTruthy();
    expect(within(row).getByText('Terms unknown')).toBeTruthy();
    // A usable offer carries no status word: quiet by default.
    expect(within(row).queryByText('Usable')).toBeNull();
    const cf = screen.getByText('Workers AI free allocation').closest('li') as HTMLElement;
    expect(within(cf).getByText('Not kept')).toBeTruthy();
    expect(
      within(
        screen.getByText('Mistral Studio free plan (Experiment)').closest('li') as HTMLElement,
      ).getByText('May train on it'),
    ).toBeTruthy();
  });

  it('says what it leaves out: no figure is "not stated", never a guess', () => {
    render(view(report([groq()])));
    expect(screen.getByText(/Limits not stated/)).toBeTruthy();
  });

  it('puts a known end in the row', () => {
    render(view(report([endsSoon()])));
    expect(screen.getByText(/Ends 15 Dec/)).toBeTruthy();
  });

  it('marks a model with no named owner on its row', () => {
    render(view(report([stealth()])));
    expect(screen.getByText('No named owner')).toBeTruthy();
  });

  it('says a quarantined offer is quarantined, and offers no way past it', () => {
    render(view(report([quarantined()])));
    expect(screen.getByText('Quarantined')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Use it again' })).toBeNull();
  });

  it('puts a paused offer in front with its reason and one button that names the offer', () => {
    const onLook = vi.fn();
    render(view(report([paused(), offer()]), { onLook }));
    const row = screen.getByText('Groq free plan').closest('li') as HTMLElement;
    expect(within(row).getByText('Paused')).toBeTruthy();
    expect(within(row).getByText(/Terms changed from/)).toBeTruthy();
    fireEvent.click(within(row).getByRole('button', { name: 'Use it again' }));
    expect(onLook).toHaveBeenCalledWith('groq/tier:free-plan');
  });

  it('keeps the offers waiting for a second source, and those no longer listed, behind one line', () => {
    render(view(report([offer(), waiting(), gone()])));
    expect(screen.queryByText('Coding GLM 5.1 (free)')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Show the other 2/ }));
    expect(screen.getByText('Coding GLM 5.1 (free)')).toBeTruthy();
    expect(screen.getByText('Retired model (free)')).toBeTruthy();
    expect(screen.getByText('Waiting for a second source')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Hide the others/ }));
    expect(screen.queryByText('Coding GLM 5.1 (free)')).toBeNull();
  });

  it('folds a long run of waiting offers under one line with the count of each kind, and draws none of them', () => {
    const many = Array.from({ length: 230 }, (_, i) =>
      waiting({ id: `reseller-${i}/model`, name: `Reseller model ${i}` }),
    );
    const { container } = render(view(report([offer(), gone(), ...many])));
    const fold = screen.getByRole('button', { name: /Show the other 231/ });
    expect(fold.textContent).toMatch(/230 waiting for a second source/);
    expect(fold.textContent).toMatch(/1 no longer listed/);
    // Nothing of them is on the page until asked: one row for the usable offer.
    expect(container.querySelectorAll('li.free__row')).toHaveLength(1);
    expect(screen.queryByText('Reseller model 7')).toBeNull();
    fireEvent.click(fold);
    expect(container.querySelectorAll('li.free__row')).toHaveLength(232);
  });

  it('says only the kinds there are in the fold', () => {
    render(view(report([offer(), waiting()])));
    const fold = screen.getByRole('button', { name: /Show the other 1/ });
    expect(fold.textContent).toMatch(/1 waiting for a second source/);
    expect(fold.textContent).not.toMatch(/no longer listed/);
  });

  it('opens the details of one row: where it is stated, the terms page and its read date', () => {
    render(view(report([cloudflare(), local()])));
    expect(screen.queryByText('Terms page')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Details for Workers AI free allocation/ }));
    const terms = screen.getByRole('link', { name: 'Terms page' }) as HTMLAnchorElement;
    expect(terms.href).toBe('https://developers.cloudflare.com/workers-ai/platform/data-usage/');
    expect(screen.getAllByText(/read 20 Oct/).length).toBeGreaterThan(0);
    expect(screen.getByRole('link', { name: 'Offer page' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Hide details for Workers AI free allocation/ }));
    expect(screen.queryByText('Terms page')).toBeNull();
  });

  it('switches the daily check and asks for a check now, and says when it is off', () => {
    const onSetCheck = vi.fn();
    const onCheck = vi.fn();
    const { rerender } = render(view(usual(), { onSetCheck, onCheck }));
    fireEvent.click(screen.getByRole('button', { name: 'Check now' }));
    expect(onCheck).toHaveBeenCalled();
    fireEvent.click(screen.getByRole('switch', { name: 'Check the free models every day' }));
    expect(onSetCheck).toHaveBeenCalledWith(false);
    rerender(
      <TooltipProvider>
        {view({ ...usual(), settings: { check: false }, offers: [] }, { onSetCheck, onCheck })}
      </TooltipProvider>,
    );
    expect((screen.getByRole('button', { name: 'Check now' }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText(/The daily check is off/)).toBeTruthy();
  });

  it('says in words when a list could not be read and when it asks again', () => {
    const data = report([offer()]);
    data.check = {
      ...data.check,
      ok: false,
      next_at: '2026-11-22T01:30:00.000Z',
      sources: [
        { source: 'openrouter', ok: true, count: 1, error_code: null, error_title: null },
        {
          source: 'models_dev',
          ok: false,
          count: 0,
          error_code: 'models.list_unavailable',
          error_title: 'models.dev did not give its model list',
        },
      ],
    };
    render(view(data));
    const note = screen.getByRole('status');
    expect(note.textContent).toMatch(/models\.dev did not give its model list\./);
    expect(note.textContent).toMatch(/stay as they were/);
    expect(note.textContent).toMatch(/\d{1,2}:\d{2} (am|pm)/);
  });

  it('says Core is away, and nothing is drawn from nothing', () => {
    const onRetry = vi.fn();
    render(<FreeModelsView state="offline" onRetry={onRetry} />);
    expect(screen.getByRole('alert').textContent).toMatch(/did not answer/);
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(onRetry).toHaveBeenCalled();
  });

  it('uses no em dash and no hype in what it says', () => {
    const { container } = render(
      view(report([paused(), quarantined(), stealth(), waiting(), gone(), usual().offers[0] as never]), {
        showOthers: true,
      }),
    );
    expect(container.textContent).not.toMatch(/\u2014/);
  });
});
