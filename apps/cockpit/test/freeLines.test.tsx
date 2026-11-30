/**
 * FR1b: the Why pane's model line says "a free offer" with the provider's data terms when one answered, and says
 * nothing more when none did; the Free models list marks an offer that stopped answering mid-request.
 */
import { TooltipProvider } from '@nvx/aperture';
import { render as plain, screen } from '@testing-library/react';
import type { ReactElement } from 'react';
import { describe, expect, it } from 'vitest';
import { FreeModelsView } from '../src/free/FreeModels';
import { marked, NOW, offer, report } from '../src/free/free.fixtures';
import { ModelLine } from '../src/receipt/whyReasons';

const render = (ui: ReactElement) => plain(<TooltipProvider>{ui}</TooltipProvider>);

const free = {
  offer_id: 'openrouter/meta-llama/llama-3.3-70b-instruct:free',
  name: 'Meta: Llama 3.3 70B Instruct (free)',
  data_terms: 'kept_30_days' as const,
  terms_words: 'Kept up to 30 days',
  terms_read: '2026-10-20',
};

describe('the Why pane model line', () => {
  it('says only who answered when no free offer did', () => {
    render(<ModelLine name="Claude Sonnet 5.5" free={null} />);
    expect(screen.getByText('Answered by Claude Sonnet 5.5.')).toBeTruthy();
    expect(screen.queryByText(/free offer/i)).toBeNull();
  });

  it('says "a free offer" and shows the terms badge when one did', () => {
    const { container } = render(<ModelLine name="Llama 3.3 70B (free)" free={free} />);
    expect(container.textContent).toContain('Answered by Llama 3.3 70B (free), a free offer.');
    const badge = screen.getByText('Kept up to 30 days');
    expect(badge.getAttribute('data-text')).toBe('badge');
    expect(badge.getAttribute('data-terms')).toBe('kept_30_days');
  });

  it('marks terms that may train, so the badge can be read at a glance', () => {
    render(
      <ModelLine
        name="Mistral Small"
        free={{ ...free, data_terms: 'may_train', terms_words: 'May train on it', terms_read: null }}
      />,
    );
    expect(screen.getByText('May train on it').getAttribute('data-terms')).toBe('may_train');
  });
});

describe('an offer that stopped answering during a request', () => {
  it('is marked in the list, with the reason on hover, while it is still a usable offer', () => {
    render(<FreeModelsView state="ready" now={NOW} data={report([marked(), offer()])} />);
    const badge = screen.getByText('Out of quota');
    expect(badge.getAttribute('data-status')).toBe('marked');
    // Only the marked offer carries it.
    expect(screen.getAllByText('Out of quota')).toHaveLength(1);
  });

  it('says it stopped answering when it is gone', () => {
    const gone = offer({
      marked: { why: 'gone', at: '2026-11-22T00:30:00.000Z', until: null, detail: 'Not found.' },
    });
    render(<FreeModelsView state="ready" now={NOW} data={report([gone])} />);
    expect(screen.getByText('Stopped answering').getAttribute('data-mark')).toBe('gone');
  });
});
