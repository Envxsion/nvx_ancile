/**
 * ------------------------------------------------------------------
 *  Title    |  Filters kept in the address
 *  Ref      |  ROADMAP W1 · lib/viewState.ts
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  A screen's filters (level, search words, time window,
 *           |  live or paused) survive a reload, Back and Forward, and
 *           |  travel in a copied link.
 *  How      |  `useFilters` reads the generic keys from the address
 *           |  and sets them with the history entry replaced, so
 *           |  changing a filter never adds an entry. A value equal to
 *           |  the screen's default is passed as undefined and so
 *           |  leaves the address. `useTextFilter` is the same for a
 *           |  search box: the box answers every keystroke at once,
 *           |  and the address follows once typing pauses.
 *  Note     |  Other keys already in the address (a selected trace)
 *           |  are kept when one filter changes.
 * ------------------------------------------------------------------
 */

import { useNavigate, useSearch } from '@tanstack/react-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { type FilterKey, type Filters, validateFilters } from './viewState';

export type FilterPatch = Partial<Record<FilterKey, string | undefined>>;

/** The search object with `patch` applied: undefined and empty values leave the address. */
export function applyPatch(prev: Record<string, unknown>, patch: FilterPatch): Record<string, unknown> {
  const next: Record<string, unknown> = { ...prev };
  for (const [k, v] of Object.entries(patch)) {
    if (v === undefined || v === '') delete next[k];
    else next[k] = v;
  }
  return next;
}

export function useFilters(): { filters: Filters; set: (patch: FilterPatch) => void } {
  const raw = useSearch({ strict: false }) as Record<string, unknown>;
  // Compared by content, so a new object from the router does not redraw a screen that did not change.
  const key = JSON.stringify(raw);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `key` stands for the content of `raw`
  const filters = useMemo(() => validateFilters(raw), [key]);
  const navigate = useNavigate();
  const nav = useRef(navigate);
  nav.current = navigate;
  const set = useCallback((patch: FilterPatch) => {
    void nav.current({
      to: '.',
      search: ((prev: Record<string, unknown>) => applyPatch(prev, patch)) as never,
      replace: true,
      resetScroll: false,
    });
  }, []);
  return { filters, set };
}

/** A search box: instant in the box, in the address after `delay` ms without typing. */
export function useTextFilter(key: FilterKey = 'q', delay = 300): [string, (v: string) => void] {
  const { filters, set } = useFilters();
  const inUrl = filters[key] ?? '';
  const [text, setText] = useState(inUrl);
  const written = useRef(inUrl);
  const setRef = useRef(set);
  setRef.current = set;
  // The address changed under us (Back, a pasted link): the box follows it.
  useEffect(() => {
    if (inUrl === written.current) return;
    written.current = inUrl;
    setText(inUrl);
  }, [inUrl]);
  useEffect(() => {
    const t = text.trim();
    if (t === written.current) return;
    const id = setTimeout(() => {
      written.current = t;
      setRef.current({ [key]: t || undefined });
    }, delay);
    return () => clearTimeout(id);
  }, [text, key, delay]);
  return [text, setText];
}
