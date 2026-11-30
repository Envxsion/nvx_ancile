/**
 * SW2: two entries of one menu can share a label (two hidden panes, both "New pane", in the title bar's "N hidden"
 * menu). The menu keyed its entries by label, so React logged "two children with the same key" on Home and could
 * drop one of them. Mounted as the title bar mounts it (DropMenu), opened as a person opens it.
 */
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DropMenu } from '../src/ui/Menu';

afterEach(() => vi.restoreAllMocks());

describe('a menu with two entries of the same name', () => {
  it('shows both and logs no duplicate-key warning', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const picked: string[] = [];
    render(
      <DropMenu
        trigger={<button type="button">2 hidden</button>}
        items={[
          { label: 'Show New pane', onSelect: () => picked.push('first') },
          { label: 'Show New pane', onSelect: () => picked.push('second') },
          { label: 'Show Sources', onSelect: () => picked.push('sources') },
        ]}
      />,
    );
    const trigger = screen.getByRole('button', { name: '2 hidden' });
    await act(async () => {
      fireEvent.pointerDown(trigger, { button: 0, pointerType: 'mouse' });
      fireEvent.keyDown(trigger, { key: 'Enter' });
    });
    const rows = await screen.findAllByRole('menuitem', { name: 'Show New pane' });
    expect(rows).toHaveLength(2);
    await act(async () => {
      fireEvent.click(rows[1] as HTMLElement);
    });
    expect(picked).toEqual(['second']);
    const warned = error.mock.calls.map((c) => String(c[0])).filter((m) => /same key/i.test(m));
    expect(warned).toEqual([]);
  });
});
