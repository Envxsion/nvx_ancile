/**
 * ------------------------------------------------------------------
 *  Title    |  The tile tabs and the command surface
 *  Ref      |  UO1e (§8)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  TileTabs keeps the keyboard path (arrows, Home, End,
 *           |  Delete to close), follows the focus with the choice,
 *           |  dims a closing tab, marks a dirty one and offers its
 *           |  menu of every tab when they do not fit. The command
 *           |  surface draws its parts with the classes its sheet
 *           |  styles, and its sheets use tokens only, with Reduced
 *           |  motion keyed on Ancile's own setting. The Night tile's
 *           |  foot is a neutral rim, not violet.
 * ------------------------------------------------------------------
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  CommandFoot,
  CommandHeading,
  CommandInputRow,
  CommandNote,
  CommandPanel,
  commandClass,
  TileTab,
  TileTabs,
} from '@nvx/aperture';
import { fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';

const APERTURE = join(__dirname, '..', '..', '..', 'packages', 'aperture', 'src');
const sheet = (name: string) => readFileSync(join(APERTURE, name), 'utf8');

function Strip({
  onClose = () => {},
  force,
  closing,
  dirty,
}: {
  onClose?: (n: string) => void;
  force?: boolean;
  closing?: string;
  dirty?: string;
}) {
  const [on, setOn] = useState('One');
  return (
    <TileTabs label="Pane tabs" forceOverflow={force} more={<button type="button">All tabs</button>}>
      {['One', 'Two', 'Three'].map((n) => (
        <TileTab
          key={n}
          active={on === n}
          label={n}
          onSelect={() => setOn(n)}
          onClose={() => onClose(n)}
          closeLabel={`Close ${n}`}
          closing={closing === n}
          dirty={dirty === n}
        />
      ))}
    </TileTabs>
  );
}

describe('TileTabs', () => {
  it('moves with the arrows, Home and End, and the choice follows the focus', () => {
    render(<Strip />);
    const tab = (n: string) => screen.getByRole('tab', { name: n });
    tab('One').focus();
    fireEvent.keyDown(tab('One'), { key: 'ArrowRight' });
    expect(tab('Two')).toHaveFocus();
    expect(tab('Two')).toHaveAttribute('aria-selected', 'true');
    fireEvent.keyDown(tab('Two'), { key: 'End' });
    expect(tab('Three')).toHaveFocus();
    fireEvent.keyDown(tab('Three'), { key: 'ArrowRight' });
    expect(tab('One')).toHaveFocus();
    fireEvent.keyDown(tab('One'), { key: 'ArrowLeft' });
    expect(tab('Three')).toHaveFocus();
    fireEvent.keyDown(tab('Three'), { key: 'Home' });
    expect(tab('One')).toHaveFocus();
  });

  it('keeps one tab in the tab order (the live one)', () => {
    render(<Strip />);
    expect(screen.getByRole('tab', { name: 'One' })).toHaveAttribute('tabindex', '0');
    expect(screen.getByRole('tab', { name: 'Two' })).toHaveAttribute('tabindex', '-1');
  });

  it('closes the tab in focus with Delete, and moves focus to its neighbour', () => {
    const onClose = vi.fn();
    render(<Strip onClose={onClose} />);
    const two = screen.getByRole('tab', { name: 'Two' });
    two.focus();
    fireEvent.keyDown(two, { key: 'Delete' });
    expect(onClose).toHaveBeenCalledWith('Two');
    expect(screen.getByRole('tab', { name: 'Three' })).toHaveFocus();
  });

  it('holds only tabs for assistive technology: a close button is for the pointer, Delete is the key', () => {
    render(<Strip />);
    const list = screen.getByRole('tablist');
    const others = [...list.querySelectorAll('button')].filter((b) => b.getAttribute('role') !== 'tab');
    expect(others).toHaveLength(3);
    for (const b of others) {
      expect(b).toHaveAttribute('aria-hidden', 'true');
      expect(b).toHaveAttribute('tabindex', '-1');
    }
    expect(screen.getByRole('tab', { name: 'One' })).toHaveAttribute('aria-keyshortcuts', 'Delete');
  });

  it('shows its menu of every tab only when they do not fit', () => {
    const { rerender } = render(<Strip />);
    expect(screen.queryByRole('button', { name: 'All tabs' })).toBeNull();
    rerender(<Strip force />);
    expect(screen.getByRole('button', { name: 'All tabs' })).toBeInTheDocument();
  });

  it('dims and disables a closing tab, and marks a dirty one', () => {
    const { rerender } = render(<Strip closing="Two" />);
    const two = screen.getByRole('tab', { name: 'Two' });
    expect(two).toBeDisabled();
    expect(two.closest('.ap-ttab')).toHaveAttribute('data-closing');
    rerender(<Strip dirty="Three" />);
    expect(screen.getByRole('img', { name: 'Unsaved changes' })).toBeInTheDocument();
  });
});

describe('command surface', () => {
  it('draws its parts with the classes its sheet styles', () => {
    const { container } = render(
      <div className={commandClass()}>
        <CommandPanel pro>
          <CommandInputRow icon={<i />} scope="Settings" busy>
            <input aria-label="Search" />
          </CommandInputRow>
          <CommandHeading label="Commands" count={3} />
          <CommandNote kind="loading">Searching…</CommandNote>
          <CommandFoot>keys</CommandFoot>
        </CommandPanel>
      </div>,
    );
    const css = sheet('command.css');
    for (const cls of [
      'ap-cmd',
      'ap-cmd__face',
      'ap-cmd__shade',
      'ap-cmd__input',
      'ap-cmd__scope',
      'ap-cmd__busy',
      'ap-cmd__count',
      'ap-cmd__note',
      'ap-cmd__foot',
    ]) {
      expect(css, cls).toContain(`.${cls}`);
      expect(container.querySelector(`.${cls}`), cls).not.toBeNull();
    }
    expect(container.querySelector('.ap-cmd__face')).toHaveAttribute('data-pro');
  });
});

describe('sheets', () => {
  const NO_LITERALS = /#[0-9a-fA-F]{3,8}\b|\brgba?\(\s*\d|\bhsla?\(/;
  it('use tokens only: no literal colours', () => {
    for (const name of ['tiletabs.css', 'command.css']) {
      const css = sheet(name).replace(/\/\*[\s\S]*?\*\//g, '');
      expect(NO_LITERALS.test(css), name).toBe(false);
    }
  });
  it('key Reduced motion on Ancile’s own setting, never the system query', () => {
    for (const name of ['tiletabs.css', 'command.css']) {
      const css = sheet(name);
      expect(css, name).not.toMatch(/prefers-reduced-motion/);
      expect(css, name).toContain("[data-motion='reduced']");
    }
  });
  it('the Night tile’s foot is a neutral rim; violet stays on a live tile', () => {
    const css = sheet('materials.css').replace(/\/\*[\s\S]*?\*\//g, '');
    const dark = css.match(/:root:not\(\[data-theme\]\) \.slab__side \{([^}]*)\}/);
    expect(dark?.[1]).toBeDefined();
    expect(dark?.[1]).not.toContain('--glow-1-rgb');
    expect(css).toMatch(/\[data-live\] > \.slab__side \{[^}]*--glow-1-rgb/);
  });
});
