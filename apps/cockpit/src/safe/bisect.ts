/**
 * ------------------------------------------------------------------
 *  Title    |  Find the cause
 *  Ref      |  ST1 §5.5, §10 (spec ST1) · ST1c
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Safe mode finds what broke: the extensions, the custom
 *           |  CSS and every settings change since the last good
 *           |  start are turned back on in halves, and the person
 *           |  says "Fine now" or "Still broken" until one is left.
 *  How      |  The suspects are gathered once (collectSuspects) and
 *           |  the run is the pure bisect in contracts. A step is
 *           |  only drawn: the look is the stored preferences with
 *           |  every suspect change put back to how it was before,
 *           |  then the ones on trial applied; the custom CSS and
 *           |  each extension run only if on trial. Nothing that is
 *           |  stored or sent is changed, so leaving restores
 *           |  exactly what was there, by construction.
 *  Note     |  The run lives in this tab (sessionStorage), so a
 *           |  reload in the middle carries on at the same step.
 * ------------------------------------------------------------------
 */

import { Preferences, prefLeaves, withPrefLeaf } from '@nvx/contracts/prefs';
import {
  answerBisect,
  type BisectState,
  bisectOn,
  type Suspect,
  startBisect,
} from '@nvx/contracts/settings-recovery';
import { entryForPref } from '@nvx/contracts/settings-registry';
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import { useProtected } from '../app/protected';
import { applyUserCss, setSafeCssTrial } from '../app/userCss';
import { useChangeLog } from '../settings/changeLog';
import { setSafeDraw, usePrefs } from '../state/prefs';
import { extensionSuspects, runExtensions } from './extensions';
import { lastGoodStart } from './goodStart';

/** A settings change that is a suspect, merged per setting: how it was before the last good start and how it is. */
export interface HeldChange {
  path: string;
  from: unknown;
  to: unknown;
  at: string;
}

/** At most this many suspects, newest changes first, so the bisect stays within six answers. */
export const MAX_SUSPECTS = 64;

const CSS_ID = 'css';

const say = (v: unknown): string => {
  if (typeof v === 'boolean') return v ? 'on' : 'off';
  if (typeof v === 'number' || typeof v === 'string') return String(v).slice(0, 24);
  return 'changed';
};

/** Everything that could be the cause, oldest first. */
export function collectSuspects(since = lastGoodStart()): {
  all: Suspect[];
  held: Record<string, HeldChange>;
} {
  const merged = new Map<string, HeldChange>();
  // The log is newest first; read it oldest first so the earliest `from` and the latest `to` are kept.
  for (const e of [...useChangeLog.getState().entries].reverse()) {
    if (e.path === 'advanced.css' || e.path.startsWith('ui.') || e.undoes) continue;
    if (Date.parse(e.at) <= since) continue;
    const have = merged.get(e.path);
    merged.set(
      e.path,
      have ? { ...have, to: e.to, at: e.at } : { path: e.path, from: e.from, to: e.to, at: e.at },
    );
  }
  const changes = [...merged.values()]
    .filter((c) => JSON.stringify(c.from) !== JSON.stringify(c.to))
    .sort((a, b) => Date.parse(a.at) - Date.parse(b.at))
    .slice(-(MAX_SUSPECTS - 2));
  const held: Record<string, HeldChange> = {};
  const all: Suspect[] = changes.map((c) => {
    const id = `set:${c.path}`;
    held[id] = c;
    const label = entryForPref(c.path)?.label ?? c.path;
    return { id, kind: 'setting', label: `${label}: ${say(c.from)} to ${say(c.to)}` };
  });
  const s = usePrefs.getState();
  if (s.prefs.advanced.css.trim() !== '' && s.cssConsent)
    all.push({ id: CSS_ID, kind: 'css', label: 'Your custom CSS' });
  all.push(...extensionSuspects());
  return { all, held };
}

/** The preferences a step draws: the stored ones, with each suspect change on trial or put back. */
export function trialPrefs(
  real: Preferences,
  held: Record<string, HeldChange>,
  on: ReadonlySet<string>,
): Preferences {
  let p = real;
  for (const [id, c] of Object.entries(held)) p = withPrefLeaf(p, c.path, on.has(id) ? c.to : c.from);
  const parsed = Preferences.safeParse(p);
  return parsed.success ? parsed.data : real;
}

interface BisectStore {
  run: BisectState | null;
  held: Record<string, HeldChange>;
  start: () => void;
  answer: (a: 'fine' | 'broken') => void;
  stop: () => void;
}

export const useBisect = create<BisectStore>()(
  persist(
    (set, get) => ({
      run: null,
      held: {},
      start: () => {
        const { all, held } = collectSuspects();
        set({ run: startBisect(all), held });
      },
      answer: (a) => {
        const run = get().run;
        if (run) set({ run: answerBisect(run, a) });
      },
      stop: () => set({ run: null, held: {} }),
    }),
    {
      name: 'nvx.ancile.safe-run',
      version: 1,
      storage: createJSONStorage(() => sessionStorage),
    },
  ),
);

/** Show or hide the custom CSS for a step (outside a step it stays off in safe mode). */
function showCss(on: boolean): void {
  setSafeCssTrial(on);
  const s = usePrefs.getState();
  applyUserCss({
    css: s.prefs.advanced.css,
    consent: s.cssConsent,
    safe: !on,
    suspended: useProtected.getState().open > 0,
  });
}

/**
 * Draw what the current step says, or plain safe mode (the default look, no custom CSS, no extensions) when no
 * run is going. Returns a stop that puts the drawing back to the stored look.
 */
export function drawSafe(): () => void {
  const draw = () => {
    const { run, held } = useBisect.getState();
    if (!run) {
      setSafeDraw(null);
      showCss(false);
      runExtensions('none');
      return;
    }
    const on = bisectOn(run);
    // The step's trial, or after the answer the suspect found (shown on while the person decides).
    setSafeDraw((real) => trialPrefs(real, held, on));
    showCss(on.has(CSS_ID));
    runExtensions(on);
  };
  draw();
  const un = useBisect.subscribe(draw);
  return () => {
    un();
    setSafeDraw(null);
    showCss(false);
  };
}

/** How the stored preferences stand, for a test of "restores exactly". */
export const snapshotStored = () => JSON.stringify(prefLeaves(usePrefs.getState().prefs));
