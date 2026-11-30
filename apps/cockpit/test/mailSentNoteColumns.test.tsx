/**
 * Two cases:
 * 1. SentNote cuts its own sentence at the thread's title with String.split, so a title that is also in the words
 *    of the line ("next", "it", "a", a number in the time) loses the end of the line.
 * 2. TwoColumns chooses its cut once per width, so a block that grows after the first layout (a lazy panel leaving
 *    its skeleton) leaves the hole the component was written to remove.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('@tanstack/react-router', () => ({
  Link: ({ children }: { children: ReactNode }) => <a href="#x">{children}</a>,
}));

import { mailKeys } from '../src/mail/api';
import { SentNote } from '../src/mail/MailRows';
import { TwoColumns } from '../src/routes/settings/TwoColumns';

afterEach(() => vi.restoreAllMocks());

describe('the sent note under a thread_message step', () => {
  const note = (title: string) => {
    const qc = new QueryClient();
    qc.setQueryData(mailKeys.thread('t1'), { received: [], sent: [] });
    const { container } = render(
      <QueryClientProvider client={qc}>
        <SentNote threadId="t1" result={{ mail_id: 'm1', to_title: title, to_thread_id: 't2' }} />
      </QueryClientProvider>,
    );
    return container.textContent;
  };

  it('says the whole line for an ordinary title', () => {
    expect(note('Drift report')).toBe('Sent to Drift report, waiting for its next turn');
  });

  it('says the whole line when the title is a word the line also uses', () => {
    expect(note('next')).toBe('Sent to next, waiting for its next turn');
    expect(note('a')).toBe('Sent to a, waiting for its next turn');
    expect(note('Sent')).toBe('Sent to Sent, waiting for its next turn');
  });
});

describe('Settings two columns after a block grows', () => {
  // Open bug: the cut is made on skeleton heights and kept until the width changes.
  it.fails('cuts again when a block grows at the same width (a lazy panel leaving its skeleton)', () => {
    const heights: Record<string, number> = { a: 40, b: 100, c: 100, d: 100 };
    let fire: () => void = () => undefined;
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(cb: () => void) {
          fire = cb;
        }
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(1500);
    const realStyle = window.getComputedStyle.bind(window);
    vi.spyOn(window, 'getComputedStyle').mockImplementation((el: Element, p?: string | null) => {
      if (el.classList.contains('st-col')) return { display: 'grid' } as CSSStyleDeclaration;
      return realStyle(el, p);
    });
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      return { height: heights[this.dataset.b ?? ''] ?? 0 } as DOMRect;
    });

    const { container } = render(
      <TwoColumns>
        {['a', 'b', 'c', 'd'].map((k) => (
          <div key={k} data-b={k} />
        ))}
      </TwoColumns>,
    );
    const firstColumn = () =>
      [...(container.querySelector('.st-col')?.children ?? [])].map((e) => (e as HTMLElement).dataset.b);
    // Skeleton heights 40 | 100 100 100: the best cut is a b | c d.
    expect(firstColumn()).toEqual(['a', 'b']);

    // The panel in block a finishes loading: 800 px. Same width; the observer fires for the height.
    heights.a = 800;
    act(() => fire());
    // Now a alone is 800 against 300; left as a b | c d it is 900 against 200, a 700 px hole under c d.
    expect(firstColumn()).toEqual(['a']);
  });
});
