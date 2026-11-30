/**
 * ------------------------------------------------------------------
 *  Title    |  A thread's view, in its address
 *  Ref      |  ROADMAP W1 · lib/viewState.ts
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  /t/<id>?panel=sources&m=<message>: which tab of the
 *           |  side panel is open and which message is selected, so a
 *           |  reload, Back, Forward and a copied link land on the
 *           |  same view.
 *  How      |  The panel tab lives in the UI store (many things open
 *           |  it: a citation, Why, a note). This keeps the two
 *           |  together. An address with ?panel= opens that tab; a tab
 *           |  someone chooses is written to the address, replacing
 *           |  the history entry. Closing the panel removes it. A
 *           |  thread with no ?panel= keeps the tab from Settings and
 *           |  writes nothing until a tab is chosen.
 *           |  ?m= is read once per change: the screen scrolls to the
 *           |  message and marks it. Selecting a message writes it back
 *           |  (replacing the entry) and does not scroll, since the
 *           |  message is already where the person is looking.
 *  Note     |  Opening a thread runs `resetDrawerTab`, which yields to
 *           |  a tab asked for in the last 1.5 s; the address-driven
 *           |  open stamps that time so it is not undone.
 * ------------------------------------------------------------------
 */

import { useNavigate, useSearch } from '@tanstack/react-router';
import { useCallback, useEffect, useMemo, useRef } from 'react';
import { type ThreadSearch, validateThreadSearch } from '../lib/viewState';
import { useUi } from '../state/ui';

export function useThreadViewUrl(threadId: string): {
  /** The message the address names, unless this window just wrote it itself. */
  message: string | undefined;
  /** A message was selected here: keep it in the address. */
  rememberMessage: (id: string) => void;
} {
  // The router hands over every key it was given next to the ones the route validated: read it again.
  const raw = useSearch({ strict: false }) as Record<string, unknown>;
  const rawKey = JSON.stringify(raw);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `rawKey` stands for the content of `raw`
  const search: ThreadSearch = useMemo(() => validateThreadSearch(raw), [rawKey]);
  const navigate = useNavigate();
  const nav = useRef(navigate);
  nav.current = navigate;
  const tab = useUi((s) => s.drawerTab);
  const tabAt = useUi((s) => s.drawerTabAt);
  const open = useUi((s) => s.drawerOpen);
  // The drawerTabAt this hook stamped itself, so its own change is not written back; and the last
  // one seen, so a tab chosen earlier in the session is not written into an address that never had it.
  const stamped = useRef(0);
  const seenAt = useRef(tabAt);
  const written = useRef<string | undefined>(undefined);
  const panelInUrl = useRef(search.panel);
  panelInUrl.current = search.panel;
  const messageInUrl = useRef(search.m);
  messageInUrl.current = search.m;

  // The address names a tab: open it.
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when the address's tab or the thread changes
  useEffect(() => {
    const panel = search.panel;
    if (!panel) return;
    const ui = useUi.getState();
    if (ui.drawerTab === panel && ui.drawerOpen) return;
    stamped.current = Date.now();
    useUi.setState({ drawerTab: panel, drawerOpen: true, drawerTabAt: stamped.current });
  }, [search.panel, threadId]);

  // Someone chose a tab: keep it in the address.
  // biome-ignore lint/correctness/useExhaustiveDependencies: only an explicit choice (drawerTabAt) writes
  useEffect(() => {
    if (tabAt === seenAt.current || tabAt === stamped.current) return;
    seenAt.current = tabAt;
    if (panelInUrl.current === tab) return;
    void nav.current({
      to: '.',
      search: ((prev: Record<string, unknown>) => ({ ...prev, panel: tab })) as never,
      replace: true,
      resetScroll: false,
    });
  }, [tabAt]);

  // The panel was closed: the address no longer names a tab.
  useEffect(() => {
    if (open || !panelInUrl.current) return;
    // The address may have just opened it (the effect above): ask the store, not the stale closure.
    if (useUi.getState().drawerOpen) return;
    void nav.current({
      to: '.',
      search: (({ panel: _gone, ...rest }: Record<string, unknown>) => rest) as never,
      replace: true,
      resetScroll: false,
    });
  }, [open]);

  // An address that names another message than the one written here is a new ask.
  useEffect(() => {
    if (search.m !== written.current) written.current = undefined;
  }, [search.m]);

  const rememberMessage = useCallback((id: string) => {
    if (messageInUrl.current === id) return;
    written.current = id;
    void nav.current({
      to: '.',
      search: ((prev: Record<string, unknown>) => ({ ...prev, m: id })) as never,
      replace: true,
      resetScroll: false,
    });
  }, []);

  return {
    message: search.m && search.m !== written.current ? search.m : undefined,
    rememberMessage,
  };
}
