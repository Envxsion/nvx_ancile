/**
 * SW2: a glossary term opens on hover after a short wait and on a click. A click, then Escape inside that wait, closed
 * the card, and then the pending hover opened it again (the sweep: "Escape did not close it" on "flow" and "manager").
 * Mounted as the pages mount it (Term), pressed as a person presses: pointer in, click, Escape.
 */
import { act, fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { glossaryEntry } from '../src/help/glossary';
import { Term } from '../src/help/Term';

// jsdom has no ResizeObserver; the popover measures itself with one.
vi.stubGlobal(
  'ResizeObserver',
  class {
    observe() {}
    unobserve() {}
    disconnect() {}
  },
);

const wait = (ms: number) => act(() => new Promise<void>((r) => setTimeout(r, ms)));

describe('a glossary term', () => {
  it('stays closed after Escape, even with its hover wait still running', async () => {
    const entry = glossaryEntry('flow');
    expect(entry, 'the glossary has "flow"').toBeTruthy();
    render(<Term id="flow">flow</Term>);
    const term = screen.getByRole('button', { name: 'flow' });
    fireEvent.mouseEnter(term);
    await act(async () => {
      fireEvent.click(term);
    });
    expect(await screen.findByText(entry?.plain ?? '')).toBeTruthy();
    await act(async () => {
      fireEvent.keyDown(document.activeElement ?? term, { key: 'Escape' });
    });
    await wait(600);
    expect(screen.queryByText(entry?.plain ?? '')).toBeNull();
  });
});
