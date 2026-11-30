import '@testing-library/jest-dom/vitest';
import { cleanup, configure } from '@testing-library/react';
import { afterEach } from 'vitest';
import { loadMarkdown } from '../src/ui/Markdown';

// The markdown chunk loads on demand in the app; here it is in before any test renders.
await loadMarkdown();

// How long findBy and waitFor wait for something that is on its way. The default, one second, is the time a
// screen with a long list takes to draw when the machine is busy (a full run, with every worker going): the
// elements do appear, a little later. The wait ends the moment they do, so this costs a passing test nothing;
// it only gives a slow draw the room a test's own limit (15 s here, 45 s in CI) already allows.
configure({ asyncUtilTimeout: process.env.CI ? 10_000 : 5_000 });

// Vitest runs without globals here, so Testing Library cannot register its
// own auto-cleanup; without this, one test's DOM leaks into the next.
afterEach(() => cleanup());

// Help progress is saved to Core a second after a change. A test that ends inside that second must not leave
// the save to fire into the next one (or after the file has ended).
afterEach(async () => (await import('../src/help/store')).cancelHelp());
// WS4: the workspace's layout is saved the same way, a moment after a change.
afterEach(async () => (await import('../src/workspace/store')).cancelWorkspaceSave());

// jsdom has no matchMedia; the shell asks for it (theme, sheets).
if (!window.matchMedia) {
  window.matchMedia = (query: string) =>
    ({
      matches: false,
      media: query,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    }) as MediaQueryList;
}
