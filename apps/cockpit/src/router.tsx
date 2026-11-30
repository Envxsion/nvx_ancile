/**
 * ------------------------------------------------------------------
 *  Title    |  Routes
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The URL is state: a thread, a notebook, a Settings row
 *           |  can all be bookmarked and restored, and so can the view
 *           |  inside them (W1).
 *  How      |  TanStack Router, code-based tree (no codegen step).
 *           |  Hovering a link preloads its route ("intent").
 *           |  Search params are plain strings (lib/viewState.ts):
 *           |  /t/<id>?panel=sources&m=<message> for a thread,
 *           |  /settings/health?tab=logs&level=error&follow=1 for a filtered page.
 *           |  Each route validates its own and drops the rest.
 * ------------------------------------------------------------------
 */

import {
  createRootRoute,
  createRoute,
  createRouter,
  lazyRouteComponent,
  type RouterHistory,
  redirect,
} from '@tanstack/react-router';
import { AppShell } from './app/AppShell';
import { keyText } from './keys/registry';
import { loadNotebook, loadThread, PRELOAD_DELAY_MS } from './lib/prefetch';
import { parseSearch, stringifySearch, validateFilters, validateThreadSearch } from './lib/viewState';
import { HomeScreen } from './routes/Home';
import { adminTarget, LEGACY_GROUP_REDIRECTS } from './settings/legacyGroups';
import { EmptyState } from './ui/primitives';

function NotFound() {
  return (
    <div className="page page--center">
      <EmptyState
        icon="search"
        title="Nothing lives at this address"
        body={`The link may be from an older version or another workspace. Press ${keyText('palette.open')} to find what you were after.`}
      />
    </div>
  );
}

const rootRoute = createRootRoute({ component: AppShell, notFoundComponent: NotFound });

const indexRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/',
  component: HomeScreen,
  // ?notebook= starts the new thread inside that notebook ("New thread here").
  validateSearch: (s: Record<string, unknown>): { notebook?: string } =>
    typeof s.notebook === 'string' && s.notebook ? { notebook: s.notebook } : {},
});
const threadRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/t/$threadId',
  // The thread screen is the biggest part of the app and Home does not need it: it loads on first use, on
  // intent (the router preloads a link's route when it is hovered) and when the browser is idle (main.tsx).
  component: lazyRouteComponent(() => import('./routes/Thread'), 'ThreadScreen'),
  // ?panel= is the side panel's tab, ?m= the message to show (lib/viewState.ts).
  validateSearch: validateThreadSearch,
  // Runs for a link only once it has been hovered or focused for PRELOAD_DELAY_MS (lib/prefetch.ts);
  // returns at once, so opening the thread never waits for it.
  loader: loadThread,
});
const notebookRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/n/$notebookId',
  component: lazyRouteComponent(() => import('./routes/Notebook'), 'NotebookScreen'),
  loader: loadNotebook,
});
const setupRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/setup',
  component: lazyRouteComponent(() => import('./routes/Setup'), 'SetupScreen'),
});

// An artifact popped out of its window into a browser window of its own (artifacts/winPopout.ts). Renders bare.
const artifactPopoutRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/artifact/popout',
  validateSearch: (s: Record<string, unknown>): { h?: string } =>
    typeof s.h === 'string' && s.h ? { h: s.h } : {},
  component: lazyRouteComponent(() => import('./routes/ArtifactPopout'), 'ArtifactPopoutRoute'),
});

// Where an ancile:// link lands (desktop/OpenScreens.tsx). Each only opens a place.
const openApprovalRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/open/approval/$approvalId',
  component: lazyRouteComponent(() => import('./desktop/OpenScreens'), 'OpenApprovalScreen'),
});
const openNewRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/open/new',
  component: lazyRouteComponent(() => import('./desktop/OpenScreens'), 'OpenNewScreen'),
  validateSearch: (s: Record<string, unknown>): { text?: string; notebook?: string } => ({
    ...(typeof s.text === 'string' && s.text ? { text: s.text.slice(0, 4000) } : {}),
    ...(typeof s.notebook === 'string' && s.notebook ? { notebook: s.notebook } : {}),
  }),
});
const openHelpRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/open/help',
  component: lazyRouteComponent(() => import('./desktop/OpenScreens'), 'OpenHelpScreen'),
  validateSearch: (s: Record<string, unknown>): { topic?: string } =>
    typeof s.topic === 'string' && s.topic ? { topic: s.topic } : {},
});
const openFlowRunRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/open/flow/$flowId/run',
  component: lazyRouteComponent(() => import('./desktop/OpenScreens'), 'OpenFlowRunScreen'),
});

// Flows (DESIGN.md §16): the editor and its canvas load on first visit.
const flowsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/flows',
  component: lazyRouteComponent(() => import('./flows/FlowsPage'), 'FlowsScreen'),
});
const flowRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/flows/$flowId',
  component: lazyRouteComponent(() => import('./flows/FlowsPage'), 'FlowEditorScreen'),
});
const notebookFlowRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/n/$notebookId/flow',
  component: lazyRouteComponent(() => import('./flows/FlowsPage'), 'NotebookFlowScreen'),
});

const settingsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/settings',
  beforeLoad: () => {
    throw redirect({ to: '/settings/$group', params: { group: 'look' } });
  },
});
const settingsGroupRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/settings/$group',
  component: lazyRouteComponent(() => import('./routes/settings/Settings'), 'SettingsScreen'),
  // An old group (appearance, layout, composer, keyboard, advanced) goes to the group that took it (ST1).
  beforeLoad: ({ params, location, search }) => {
    const to = LEGACY_GROUP_REDIRECTS[params.group];
    if (to)
      throw redirect({
        to: '/settings/$group',
        params: { group: to.group },
        hash: location.hash || to.hash || '',
        // What the old address carried (?key=runpod on API keys) goes with it.
        search: search as never,
        replace: true,
      });
  },
  // ?q= is the search box; ?key= the key slot to show (lib/viewState.ts).
  validateSearch: validateFilters,
});

// Admin is gone (ST1): every /admin address goes to the group and row that took the page, keeping its
// filters, so a bookmark, an old guide step or a notice from Core never lands on nothing.
const toSettings = (section: string | undefined, search: Record<string, unknown>, hash: string) => {
  const t = adminTarget(section, search, hash);
  return redirect({
    to: '/settings/$group',
    params: { group: t.group },
    hash: t.hash,
    search: t.search as never,
    replace: true,
  });
};
const adminRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/admin',
  validateSearch: (s: Record<string, unknown>) => s,
  beforeLoad: ({ search, location }) => {
    throw toSettings(undefined, search, location.hash);
  },
});
const adminSectionRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/admin/$section',
  validateSearch: (s: Record<string, unknown>) => s,
  beforeLoad: ({ params, search, location }) => {
    throw toSettings(params.section, search, location.hash);
  },
});

// Places that used to be reachable by a second address (ROADMAP NV2). Each destination has one home;
// the old address still lands there, so a bookmark or an old link never breaks.
const automationsAliasRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/automations',
  beforeLoad: ({ search, location }) => {
    throw toSettings('automations', search as Record<string, unknown>, location.hash);
  },
});

export const routeTree = rootRoute.addChildren([
  indexRoute,
  threadRoute,
  notebookRoute,
  notebookFlowRoute,
  flowsRoute,
  flowRoute,
  setupRoute,
  artifactPopoutRoute,
  openApprovalRoute,
  openNewRoute,
  openHelpRoute,
  openFlowRunRoute,
  settingsRoute,
  automationsAliasRoute,
  settingsGroupRoute,
  adminRoute,
  adminSectionRoute,
]);

/** Hover or focus loads a link's code and, after a short rest, its data (lib/prefetch.ts). */
export function createAppRouter(history?: RouterHistory) {
  return createRouter({
    routeTree,
    ...(history && { history }),
    defaultPreload: 'intent',
    defaultPreloadDelay: PRELOAD_DELAY_MS,
    scrollRestoration: false,
    // Plain strings in the address, so ?follow=1 stays "1" and a search for 2026 stays text.
    parseSearch,
    stringifySearch,
  });
}

export const router = createAppRouter();

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router;
  }
}
