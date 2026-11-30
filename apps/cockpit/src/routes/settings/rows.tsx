/**
 * ------------------------------------------------------------------
 *  Title    |  Settings blocks and override notes
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  What the pages that stand in the new Settings until
 *           |  ST1b moves them in still share: a titled block, the
 *           |  search words, and the notes a row shows while something
 *           |  else overrides it.
 *  How      |  The rows of the four built groups are drawn from the
 *           |  registry (SettingRow.tsx). A row that another setting,
 *           |  the OS or the frame governor can override shows a note
 *           |  while that is so, naming (and linking) what overrides
 *           |  it: OVERRIDES below, read from the resolved look
 *           |  (lookOf), keyed by Preferences path.
 * ------------------------------------------------------------------
 */

import type { Preferences, PrefGroup } from '@nvx/contracts';
import { Link } from '@tanstack/react-router';
import { type ComponentType, createContext, type ReactNode } from 'react';
import { useMediaQuery } from '../../lib/useMediaQuery';
import { caption, MODE_LABEL, stepDown, useFidelity } from '../../runtime/fidelity';
import { lookOf, usePrefs } from '../../state/prefs';
import { Icon } from '../../ui/Icon';

export const SearchContext = createContext('');

export function matches(q: string, ...words: (string | undefined)[]): boolean {
  if (!q.trim()) return true;
  const hay = words.join(' ').toLowerCase();
  return q
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .every((t) => hay.includes(t));
}

export function Block({
  title,
  children,
  lede,
  tour,
}: {
  title: string;
  children: ReactNode;
  lede?: string;
  /** A guide tour can light this block (help/tours.ts). */
  tour?: string;
}) {
  return (
    // data-rows: hidden when a search leaves it no rows (kit.css).
    <section className="setting-block" data-rows data-tour={tour}>
      <header className="setting-block__head">
        <h2>{title}</h2>
        {lede ? <p className="mute">{lede}</p> : null}
      </header>
      <div className="setting-block__rows">{children}</div>
    </section>
  );
}

export function useSet<G extends PrefGroup>(group: G) {
  const set = usePrefs((s) => s.set);
  return (patch: Partial<ReturnType<typeof usePrefs.getState>['prefs'][G]>) => set(group, patch);
}

/**
 * What stops glass and grain showing although they are chosen, read from
 * the resolved look (lookOf: the same look the document wears) and put
 * down to the setting that did it. Transparency first: it is a person's
 * own choice, or their system's; then Effects (Light, or Automatic while
 * the frame governor has it light).
 */
export type LookOverride =
  | 'transparency'
  | 'system-transparency'
  | 'unsupported'
  | 'effects'
  | 'effects-auto';

export function lookOverride(
  prefs: Preferences,
  eased: number,
  what: 'glass' | 'grain' = 'glass',
): LookOverride | null {
  const look = lookOf(prefs, eased);
  if (look.transparency === 'reduced')
    return prefs.accessibility.transparency === 'reduced' ? 'transparency' : 'system-transparency';
  // This window cannot blur (lookOf made the material solid); the grain does not need it.
  if (what === 'glass' && prefs.appearance.material === 'glass' && look.material === 'solid')
    return 'unsupported';
  if (look.fx === 'lite') return prefs.advanced.performance === 'performance' ? 'effects' : 'effects-auto';
  return null;
}

const TRANSPARENCY_QUERY = '(prefers-reduced-transparency: reduce)';
const MOTION_QUERY = '(prefers-reduced-motion: reduce)';

/** lookOverride, live: the prefs, the governor and the OS. */
export function useLookOverride(what: 'glass' | 'grain' = 'glass'): LookOverride | null {
  const prefs = usePrefs((s) => s.prefs);
  const eased = usePrefs((s) => s.eased);
  // Auto may be on another mode after the machine is read (power, display).
  useFidelity((s) => s.auto);
  // lookOf asks the OS itself; subscribing here redraws the row when it changes.
  useMediaQuery(TRANSPARENCY_QUERY);
  return lookOverride(prefs, eased, what);
}

/** The line under a row's words that says why its choice is not in force. */
export function RowNote({ children }: { children: ReactNode }) {
  return (
    <p className="setting__note">
      <Icon name="info" size={12} />
      <span>{children}</span>
    </p>
  );
}

/** Surfaces and Film grain: a note only while the chosen glass or grain is overridden. */
function LookNote({ what }: { what: 'glass' | 'grain' }) {
  const chosen = usePrefs((s) =>
    what === 'glass' ? s.prefs.appearance.material === 'glass' : s.prefs.appearance.grain,
  );
  const why = useLookOverride(what);
  if (!chosen || !why) return null;
  return (
    <RowNote>
      <OverrideNote what={what} why={why} />
    </RowNote>
  );
}

/** Motion and Transparency on System: what that comes to while the OS asks for less. */
function SystemNote({ what }: { what: 'motion' | 'transparency' }) {
  const system = usePrefs((s) => s.prefs.accessibility[what] === 'system');
  const reduces = useMediaQuery(what === 'motion' ? MOTION_QUERY : TRANSPARENCY_QUERY);
  if (!system || !reduces) return null;
  return (
    <RowNote>
      {what === 'motion'
        ? 'Reduced: your system asks for less motion.'
        : 'Reduced: your system asks for less transparency, so glass is solid and the grain is off.'}
    </RowNote>
  );
}

/**
 * Effects on Auto: what Auto comes to on this computer, live (the caption), and a line while the frame
 * governor has eased it down.
 */
function EffectsNote() {
  const auto = usePrefs((s) => s.prefs.advanced.performance === 'auto');
  const eased = usePrefs((s) => s.eased);
  const pick = useFidelity((s) => s.pick);
  const now = useFidelity((s) => s.auto);
  if (!auto) return null;
  const mode = stepDown(now, eased);
  return (
    <RowNote>
      <span title={`Chosen because ${pick.why}.`}>{caption(pick)}</span>
      {eased > 0 && mode !== now ? ` Easing to ${MODE_LABEL[mode]} for now: frames were dropping.` : ''}
    </RowNote>
  );
}

/** The rows something else can override, each with the note that says so (keyed by Preferences path). */
export const OVERRIDES: Partial<Record<string, ComponentType>> = {
  'appearance.material': () => <LookNote what="glass" />,
  'appearance.grain': () => <LookNote what="grain" />,
  'accessibility.motion': () => <SystemNote what="motion" />,
  'accessibility.transparency': () => <SystemNote what="transparency" />,
  'advanced.performance': EffectsNote,
};

/** A link to the row that overrides this one, by its address in the new Settings (ST1). */
function SettingLink({
  group,
  hash,
  children,
}: {
  group: 'accessibility' | 'look';
  hash: string;
  children: ReactNode;
}) {
  return (
    <Link to="/settings/$group" params={{ group }} hash={hash}>
      {children}
    </Link>
  );
}

/** The note on a Materials row while an override is in force, naming and linking it. */
export function OverrideNote({ what, why }: { what: 'glass' | 'grain'; why: LookOverride }) {
  const off = what === 'glass' ? 'Solid' : 'Off';
  const transparency = (
    <SettingLink group="accessibility" hash="transparency">
      Transparency
    </SettingLink>
  );
  const effects = (
    <SettingLink group="look" hash="effects">
      Effects
    </SettingLink>
  );
  switch (why) {
    case 'transparency':
      return (
        <>
          {off} while {transparency} is reduced.
        </>
      );
    case 'system-transparency':
      return (
        <>
          {off} while your system reduces transparency (see {transparency}).
        </>
      );
    case 'unsupported':
      return (
        <>
          Solid here: this window cannot blur what is behind a surface, so glass would only be a see-through
          tint. Updating Microsoft Edge WebView2, or your browser, brings it back.
        </>
      );
    case 'effects':
      return (
        <>
          {off} while {effects} is Performance.
        </>
      );
    case 'effects-auto':
      return (
        <>
          {off} for now: {effects} eased down to Performance because frames were dropping.
        </>
      );
  }
}
