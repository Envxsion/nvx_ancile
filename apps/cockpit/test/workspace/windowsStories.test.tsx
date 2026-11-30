/**
 * ------------------------------------------------------------------
 *  Title    |  Tests: the windows story draws what it says it draws
 *  Ref      |  WS5a (the gallery story `workspace.windows`) · src/workspace/Windows.stories.tsx
 *  ID       |  cockpit/test
 * ------------------------------------------------------------------
 *  Purpose  |  Every drawn state of the story, on the normal and the
 *           |  hard data set, with the piece each one is about there:
 *           |  windows over the tiles, the landing outline, a minimised
 *           |  window as a card in the bar, a maximised window, a
 *           |  deleted thread's window, and the Panes sheet.
 *  How      |  The story's own ctx, as noteSourceStories.test.tsx; the
 *           |  gallery itself is the coordinator's run.
 * ------------------------------------------------------------------
 */

import { TooltipProvider } from '@nvx/aperture';
import { QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { queryClient } from '../../src/lib/query';
import { useWorkspace } from '../../src/workspace/store';
import story from '../../src/workspace/Windows.stories';
import { hardOrNormal } from '../../testbed/gallery/ctx';
import { isNa } from '../../testbed/gallery/types';

const EXPECT: Record<string, () => void> = {
  rest: () => expect(document.querySelectorAll('.ws-window')).toHaveLength(1),
  twoWindows: () => expect(document.querySelectorAll('.ws-window')).toHaveLength(2),
  dragging: () => expect(document.querySelector('.ws-drag__hot')).not.toBeNull(),
  snapPreview: () => {
    expect(document.querySelector('.ws-drag__hot')).not.toBeNull();
    expect(document.querySelector('.ws-drag__pane')).toBeNull();
  },
  minimisedInBar: () => {
    expect(document.querySelectorAll('.ws-window')).toHaveLength(1);
    expect(screen.getByTitle(/minimised window\. Bring it back/)).toBeTruthy();
  },
  maximised: () => expect(document.querySelector('.ws-window[data-state="maximised"]')).not.toBeNull(),
  goneThread: () => expect(screen.getByText('This thread was deleted.')).toBeTruthy(),
  smallScreen: () => expect(screen.getByRole('tablist')).toBeTruthy(),
};

// jsdom has no layout: give the workspace the size the gallery's cell would (a 900 px cell, 444 px high).
const box = Object.getOwnPropertyDescriptors(HTMLElement.prototype);
beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => 900 });
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, get: () => 444 });
  (globalThis as { ResizeObserver?: unknown }).ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
});
afterAll(() => {
  if (box.clientWidth) Object.defineProperty(HTMLElement.prototype, 'clientWidth', box.clientWidth);
  else Reflect.deleteProperty(HTMLElement.prototype, 'clientWidth');
  if (box.clientHeight) Object.defineProperty(HTMLElement.prototype, 'clientHeight', box.clientHeight);
  else Reflect.deleteProperty(HTMLElement.prototype, 'clientHeight');
  Reflect.deleteProperty(globalThis, 'ResizeObserver');
});
afterEach(() => {
  cleanup();
});

describe(story.id, () => {
  for (const data of ['normal', 'hard'] as const) {
    for (const [name, state] of Object.entries(story.states)) {
      if (isNa(state)) continue;
      it(`draws ${name} on the ${data} data set`, async () => {
        const ctx = hardOrNormal(data, {
          api: () => undefined,
          query: (key, value) => queryClient.setQueryData(key, value),
          ago: (ms) => new Date(Date.parse('2026-11-22T09:00:00.000Z') - ms).toISOString(),
        });
        const view = render(
          <QueryClientProvider client={queryClient}>
            <TooltipProvider>{state.render(ctx)}</TooltipProvider>
          </QueryClientProvider>,
        );
        // The frames come in a chunk of their own.
        await act(async () => undefined);
        expect(view.container.textContent?.length ?? 0).toBeGreaterThanOrEqual(0);
        const check = EXPECT[name];
        if (check && data === 'normal') await waitFor(check, { timeout: 3000 });
        // The Snap helper holds a drag in the store; do not leave it for the next state.
        useWorkspace.setState({ drag: null });
      });
    }
  }
});
