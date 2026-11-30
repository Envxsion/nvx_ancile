/**
 * ------------------------------------------------------------------
 *  Title    |  Tests: where a dragged pane lands
 *  Ref      |  WS4
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Beside a pane, on it as a tab, docked at an edge,
 *           |  folded into the bar, or nowhere (home); and the drop
 *           |  makes the move it showed, with the words it says.
 * ------------------------------------------------------------------
 */

import { describe, expect, it } from 'vitest';
import { place } from '../../src/workspace/geometry';
import { land } from '../../src/workspace/moves';
import { groupOf, groupsOf, single, split, stackOn, surfacesOf, VIEW } from '../../src/workspace/tree';
import { targetAt, type ZonePane } from '../../src/workspace/zones';

const WS = { x: 0, y: 0, w: 1000, h: 600 };
const label = (s: string) => (s === VIEW ? 'the thread' : s.replace('panel:', ''));

function panesOf(l: ReturnType<typeof single>): ZonePane[] {
  const { groups } = place(l.root, WS, 6);
  return groupsOf(l.root).map((g) => ({
    id: g.id,
    active: g.active,
    tabs: g.tabs,
    rect: groups.get(g.id) as never,
  }));
}

describe('drop targets', () => {
  const l = stackOn(split(single(), VIEW, 'right', 'panel:sources', 0.4), 'panel:sources', 'panel:notes');
  const panes = panesOf(l);

  it('lands beside a pane near its side, with the outline on that half', () => {
    const t = targetAt(panes, WS, { x: 60, y: 300 }, 'panel:notes', false, label);
    expect(t).toMatchObject({ kind: 'split', target: VIEW, side: 'left', label: 'Left of the thread' });
    expect(t?.rect.w).toBe(Math.round((panes[0]?.rect.w ?? 0) / 2));
  });

  it('stacks as a tab in the middle of a pane', () => {
    expect(targetAt(panes, WS, { x: 300, y: 300 }, 'panel:notes', false, label)).toMatchObject({
      kind: 'stack',
      target: VIEW,
      label: 'Stack as a tab',
    });
  });

  it('docks at an edge of the workspace', () => {
    expect(targetAt(panes, WS, { x: 500, y: 592 }, 'panel:notes', false, label)).toMatchObject({
      kind: 'dock',
      side: 'down',
      label: 'Dock at the bottom',
    });
  });

  it('folds into the bar below the workspace, but never the screen', () => {
    expect(targetAt(panes, WS, { x: 500, y: 640 }, 'panel:notes', false, label)?.kind).toBe('fold');
    expect(targetAt(panes, WS, { x: 500, y: 640 }, VIEW, true, label)).toBeNull();
  });

  it('cannot land a pane on itself, but a tab may leave its pane for a side of it', () => {
    expect(targetAt(panes, WS, { x: 800, y: 300 }, 'panel:notes', true, label)).toBeNull();
    expect(targetAt(panes, WS, { x: 800, y: 300 }, 'panel:notes', false, label)).toBeNull();
    expect(targetAt(panes, WS, { x: 990, y: 300 }, 'panel:notes', false, label)?.kind).toBe('dock');
    expect(targetAt(panes, WS, { x: 940, y: 300 }, 'panel:notes', false, label)).toMatchObject({
      kind: 'split',
      target: 'panel:sources',
      side: 'right',
    });
  });

  it('goes home outside the workspace', () => {
    expect(targetAt(panes, WS, { x: -20, y: 300 }, 'panel:notes', false, label)).toBeNull();
  });
});

describe('dropping', () => {
  const l = stackOn(split(single(), VIEW, 'right', 'panel:sources', 0.4), 'panel:sources', 'panel:notes');

  it('makes the move the outline showed, and says it', () => {
    const t = targetAt(panesOf(l), WS, { x: 60, y: 300 }, 'panel:notes', false, label);
    const m = land(l, 'panel:notes', false, t as NonNullable<typeof t>, label);
    expect(surfacesOf(m.layout.root)).toEqual(['panel:notes', VIEW, 'panel:sources']);
    expect(m.words).toBe('notes moved to the left of the thread');
  });

  it('moves a whole pane, docks a tab, and folds into the bar', () => {
    const whole = land(
      l,
      'panel:sources',
      true,
      { kind: 'split', target: VIEW, side: 'left', rect: WS, label: '' },
      label,
    );
    expect(groupOf(whole.layout.root, 'panel:notes')?.tabs).toEqual(['panel:notes', 'panel:sources']);
    expect(surfacesOf(whole.layout.root)[2]).toBe(VIEW);
    const docked = land(l, 'panel:notes', false, { kind: 'dock', side: 'down', rect: WS, label: '' }, label);
    expect(groupOf(docked.layout.root, 'panel:notes')?.tabs).toEqual(['panel:notes']);
    expect(docked.words).toBe('notes docked at the bottom');
    const folded = land(l, 'panel:notes', false, { kind: 'fold', rect: WS, label: '' }, label);
    expect(folded.layout.folded.map((f) => f.tabs)).toEqual([['panel:notes']]);
    expect(groupOf(folded.layout.root, 'panel:sources')?.tabs).toEqual(['panel:sources']);
  });
});
