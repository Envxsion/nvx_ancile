/**
 * ------------------------------------------------------------------
 *  Title    |  Cockpit entry
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Start the app. The stylesheets load first, from
 *           |  styles/all.ts in cascade order: the family tokens, then
 *           |  Ancile's identity (it overrides only the accent and the
 *           |  mark, DESIGN.md §13), the preference layer (prefs.css,
 *           |  which every setting drives through attributes on
 *           |  <html>), the Pro layer and the app styles.
 * ------------------------------------------------------------------
 */

import './lib/perfBoot';
import './lib/strict';
import './styles/all';

import { installDismissGuard, TooltipProvider } from '@nvx/aperture';
import { PersistQueryClientProvider } from '@tanstack/react-query-persist-client';
import { RouterProvider } from '@tanstack/react-router';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { StartupGate } from './app/StartupScreen';
import { isBusFed } from './lib/busFed';
import { MotionPrefs } from './lib/motion';
import { CACHE_BUSTER, persistable, persister, queryClient } from './lib/query';
import { markRuntime } from './lib/runtime';
import { router } from './router';
import { useUi } from './state/ui';
import { ErrorBoundary } from './ui/ErrorBoundary';
import { preloadOnIdle } from './ui/lazyHost';
import { loadMarkdown } from './ui/Markdown';

markRuntime();
// PX2: a menu or popover closes on a click away even where a canvas or a handler stops the press (aperture/dismiss.ts).
installDismissGuard();
// Dev only: a handle for scripts that seed the stores to draw states demo data cannot reach.
if (import.meta.env.DEV)
  void Promise.all([
    import('./auto/store'),
    import('./editors/store'),
    import('./engines/notice'),
    import('./artifacts/store'),
    import('./code/store'),
  ]).then(([auto, editors, notice, artifacts, code]) => {
    (window as unknown as { __ancile: unknown }).__ancile = {
      queryClient,
      useUi,
      useAuto: auto.useAuto,
      openEditor: editors.openEditor,
      showContextNotice: notice.showContextNotice,
      openArtifact: artifacts.openArtifact,
      openFile: code.openFile,
    };
  });
const root = document.getElementById('root');
if (!root) throw new Error('index.html is missing #root');

createRoot(root).render(
  <StrictMode>
    <PersistQueryClientProvider
      client={queryClient}
      // What a topic keeps fresh is never "old", so what came back from the saved cache is asked for again
      // now that Core can answer (a week-old licence view would otherwise stand until a message said so).
      onSuccess={() => void queryClient.invalidateQueries({ predicate: (q) => isBusFed(q.queryKey) })}
      persistOptions={{
        persister,
        buster: CACHE_BUSTER,
        maxAge: 1000 * 60 * 60 * 24 * 7,
        // The sample workspace is never remembered as if it were yours.
        dehydrateOptions: {
          // Large and live queries stay out (lib/query.ts); what is kept is trimmed when written.
          shouldDehydrateQuery: (q) => persistable(q.queryKey, q.state.status) && !useUi.getState().demo,
        },
      }}
    >
      {/* Motion follows Settings → Accessibility → Motion, not only the OS. */}
      <MotionPrefs>
        <TooltipProvider>
          {/* Core stopped before opening the database: its start-up screen instead of the app. */}
          <ErrorBoundary scope="shell">
            <StartupGate>
              <RouterProvider router={router} />
            </StartupGate>
          </ErrorBoundary>
        </TooltipProvider>
      </MotionPrefs>
    </PersistQueryClientProvider>
  </StrictMode>,
);

// The markdown chunk is fetched now that the shell is on its way, not when the first answer needs it.
void loadMarkdown();
// The thread screen and what it loads on demand come in once the page has drawn and the browser is idle. They
// are asked for by path here, not through the screens' own exports: importing a screen to reach its loader
// would put the whole screen in the first download.
preloadOnIdle(
  () => import('./routes/Thread'),
  () => import('./receipt/Receipt'),
  () => import('./thread/Teamwork'),
  () => import('./claudecode/LiveBar'),
);
