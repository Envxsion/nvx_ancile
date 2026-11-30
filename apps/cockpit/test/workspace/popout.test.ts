/**
 * ------------------------------------------------------------------
 *  Title    |  Tests: a pane in a window of its own
 *  Ref      |  WS1 (pop-out windows) · lib/newWindow.ts (W1)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Every surface has an address a new window can open: a
 *           |  thread its own, the screen where it is, anything else
 *           |  `?pane=` (the side panel's beside the thread it follows).
 * ------------------------------------------------------------------
 */

import { describe, expect, it } from 'vitest';
import { isContextual, popOutPath } from '../../src/workspace/AppWorkspace';

describe('opening a pane in a new window', () => {
  it('gives each surface an address of its own', () => {
    expect(popOutPath('view', '/t/abc')).toBe('/t/abc');
    expect(popOutPath('thread:xyz', '/t/abc')).toBe('/t/xyz');
    expect(popOutPath('panel:sources', '/t/abc')).toBe('/t/abc?pane=panel%3Asources');
    expect(popOutPath('panel:sources', '/settings/look')).toBe('/?pane=panel%3Asources');
    expect(popOutPath('usage', '/n/nb1')).toBe('/?pane=usage');
  });

  it('shows the side panel beside a thread or a notebook only, never on the flow canvas', () => {
    expect(isContextual('/t/abc')).toBe(true);
    expect(isContextual('/n/nb1')).toBe(true);
    expect(isContextual('/n/nb1/flow/f1')).toBe(false);
    expect(isContextual('/settings/look')).toBe(false);
  });
});
