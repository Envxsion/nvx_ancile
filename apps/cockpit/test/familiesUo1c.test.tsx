/**
 * ------------------------------------------------------------------
 *  Title    |  The tile family's behaviour and sheet
 *  Ref      |  UO1c (§8)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  A Tile is a slab that carries its contract (intent,
 *           |  minimum size), draws the focus line only on the tile in
 *           |  use, keeps the keyboard path through its head in
 *           |  reading order, holds its back hidden and out of reach
 *           |  until PX1 turns it, and hands its fold to anything
 *           |  inside. Its sheet uses tokens only, draws no cast while
 *           |  idle, and keys Reduced motion on Ancile's own setting.
 * ------------------------------------------------------------------
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Tile, useTile } from '@nvx/aperture';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

const APERTURE = join(__dirname, '..', '..', '..', 'packages', 'aperture', 'src');
const sheet = () => readFileSync(join(APERTURE, 'tile.css'), 'utf8');

function FoldButton() {
  const t = useTile();
  return (
    <button type="button" onClick={() => t.fold?.()} disabled={!t.fold}>
      Fold
    </button>
  );
}

function Head() {
  return (
    <>
      <div role="tablist" aria-label="Tabs">
        <button type="button" role="tab" aria-selected="true">
          First
        </button>
      </div>
      <button type="button">Pane menu</button>
      <FoldButton />
    </>
  );
}

describe('Tile', () => {
  it('is a slab that carries its intent and minimum size', () => {
    const { container } = render(
      <Tile intent="watch" minSize={{ w: 280, h: 200 }} head={<Head />}>
        body
      </Tile>,
    );
    const tile = container.firstElementChild as HTMLElement;
    expect(tile.classList.contains('slab')).toBe(true);
    expect(tile.classList.contains('ap-tile')).toBe(true);
    expect(tile.dataset.intent).toBe('watch');
    expect(tile.dataset.minW).toBe('280');
    expect(tile.dataset.minH).toBe('200');
    expect(tile.dataset.depth).toBe('2');
    expect(tile.querySelector('.ap-tile__head')).not.toBeNull();
    expect(tile.querySelector('.ap-tile__body')?.textContent).toBe('body');
  });

  it('draws the focus line only on the tile in use', () => {
    const { container, rerender } = render(<Tile intent="read" head={<Head />} />);
    const tile = container.firstElementChild as HTMLElement;
    expect(tile.hasAttribute('data-focused')).toBe(false);
    rerender(<Tile intent="read" focused head={<Head />} />);
    expect(tile.hasAttribute('data-focused')).toBe(true);
  });

  it('is lifted to layer 3 while held, and moves without its cast', () => {
    const { container } = render(<Tile intent="read" held head={<Head />} />);
    const tile = container.firstElementChild as HTMLElement;
    expect(tile.dataset.depth).toBe('3');
    expect(tile.hasAttribute('data-moving')).toBe(true);
  });

  it('carries the private and Pro edges', () => {
    const { container } = render(<Tile intent="read" privacy="private" edition="pro" head={<Head />} />);
    const tile = container.firstElementChild as HTMLElement;
    expect(tile.dataset.privacy).toBe('private');
    expect(tile.dataset.edition).toBe('pro');
  });

  it('keeps the keyboard path through its head in reading order, and the back out of it', () => {
    const { container } = render(
      <>
        <button type="button">Before</button>
        <Tile
          intent="read"
          focused
          head={<Head />}
          back={<button type="button">Back setting</button>}
          onFold={() => {}}
        >
          <button type="button">Inside</button>
        </Tile>
      </>,
    );
    // Tab follows the document order of what can take focus; nothing in the tile reorders it (no tabindex > 0).
    const path = [...container.querySelectorAll<HTMLElement>('button, [tabindex]')]
      .filter((el) => !el.closest('[hidden]') && el.tabIndex >= 0)
      .map((el) => el.textContent);
    expect(path).toEqual(['Before', 'First', 'Pane menu', 'Fold', 'Inside']);
    expect(container.querySelector('[tabindex]:not([tabindex="-1"]):not([tabindex="0"])')).toBeNull();
    // The back is held hidden until PX1 turns the tile: not read out, not reachable.
    expect(screen.queryByRole('button', { name: 'Back setting' })).toBeNull();
  });

  it('hands its fold to anything inside it, and none when it cannot fold', () => {
    const fold = vi.fn();
    const { rerender } = render(<Tile intent="read" head={<Head />} onFold={fold} />);
    fireEvent.click(screen.getByRole('button', { name: 'Fold' }));
    expect(fold).toHaveBeenCalledTimes(1);
    rerender(<Tile intent="read" head={<Head />} />);
    expect(screen.getByRole('button', { name: 'Fold' })).toBeDisabled();
  });

  it('draws dock marks outside the clipped face, hidden from assistive tech', () => {
    const { container } = render(<Tile intent="read" head={<Head />} />);
    const tile = container.firstElementChild as HTMLElement;
    const docks = tile.querySelectorAll(':scope > .ap-tile__dock');
    expect(docks).toHaveLength(2);
    for (const d of docks) expect(d.getAttribute('aria-hidden')).toBe('true');
    expect(tile.querySelector('.slab__face .ap-tile__dock')).toBeNull();
  });
});

describe('tile.css', () => {
  it('uses tokens only: no literal colours or font sizes', () => {
    const css = sheet().replace(/\/\*[\s\S]*?\*\//g, '');
    expect(css).not.toMatch(/#[0-9a-f]{3,8}\b/i);
    expect(css).not.toMatch(/rgba?\(\s*\d/);
    expect(css).not.toMatch(/font-size:\s*\d/);
  });

  it('draws no cast while a tile is idle (a tile is not a raised layer)', () => {
    expect(sheet()).toMatch(/\.ap-tile:not\(\[data-live\]\) \.slab__cast \{\s*display: none;/);
    expect(sheet()).not.toMatch(/box-shadow:\s*var\(--shadow-(pop|modal)/);
  });

  it('keys Reduced motion on Ancile’s own setting, never the media query', () => {
    expect(sheet()).toContain(":root[data-motion='reduced']");
    expect(sheet()).not.toContain('prefers-reduced-motion');
  });

  it('spends the signal on the focus line alone', () => {
    const uses = sheet().match(/var\(--signal\)/g) ?? [];
    expect(uses).toHaveLength(1);
  });
});
