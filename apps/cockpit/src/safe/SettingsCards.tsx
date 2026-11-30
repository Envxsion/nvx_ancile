/**
 * ------------------------------------------------------------------
 *  Title    |  Cards at the top of Settings
 *  Ref      |  ST1 §5.7, §5.8, §7 (spec ST1) · ST1c
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Two quiet cards that show only when they have
 *           |  something to say. A conflict: a change made while
 *           |  Core was away met a newer value set elsewhere, both
 *           |  are shown, and you choose. A suggestion: one, from a
 *           |  figure measured on this computer, with its reason.
 *  How      |  Conflicts read the change log (settings/changeLog.ts).
 *           |  The suggestion reads measure.ts, the change log and
 *           |  the battery reading, asks no model, shows at most one,
 *           |  never in Performance. One compact row: a sentence, one
 *           |  primary action, "Not now" (for this visit) and a close
 *           |  mark that ends it for good in one click.
 * ------------------------------------------------------------------
 */

import { Button, IconButton } from '@nvx/aperture';
import { prefLeaves } from '@nvx/contracts/prefs';
import {
  type Measured,
  pickSuggestion,
  type Suggestion as SuggestionT,
} from '@nvx/contracts/settings-recovery';
import { entryForPref } from '@nvx/contracts/settings-registry';
import { useEffect, useState } from 'react';
import { type LocalChange, useChangeLog } from '../settings/changeLog';
import { slowFramesToday } from '../settings/measure';
import { scheduleFlush } from '../settings/sync';
import { applyLeaf } from '../settings/undo';
import { usePrefs } from '../state/prefs';
import { Icon } from '../ui/Icon';
import '../styles/safe.css';

const show = (v: unknown): string =>
  typeof v === 'boolean'
    ? v
      ? 'On'
      : 'Off'
    : typeof v === 'string' || typeof v === 'number'
      ? String(v)
      : 'changed';

function Conflict({ c }: { c: LocalChange }) {
  const x = c.conflict;
  if (!x) return null;
  const label = entryForPref(c.path)?.label ?? c.path;
  return (
    <div
      className="rc-slim"
      data-state="conflict"
      role="group"
      aria-label={`${label} was changed in two places`}
    >
      <Icon name="info" size={14} />
      <div className="rc-slim__text">
        <strong>{label} was changed in two places.</strong>
        <div className="rc-slim__vals">
          <span>Yours, made while Ancile’s core was away: {show(c.to)}</span>
          <span>
            Set by {x.author} later: {show(x.theirs)}
          </span>
        </div>
      </div>
      <div className="rc-slim__actions">
        <Button
          type="button"
          variant="quiet"
          size="sm"
          onClick={() => {
            // Sent again as an ordinary change, from the value that is there now.
            useChangeLog.getState().patch(c.id, { conflict: undefined, queued: false, from: x.theirs });
            scheduleFlush(50);
          }}
        >
          Keep mine
        </Button>
        <Button
          type="button"
          variant="quiet"
          size="sm"
          onClick={() => {
            applyLeaf(c.path, x.theirs, { silent: true });
            useChangeLog.setState((s) => ({ entries: s.entries.filter((e) => e.id !== c.id) }));
          }}
        >
          Use the other one
        </Button>
      </div>
    </div>
  );
}

export function Conflicts() {
  const entries = useChangeLog((s) => s.entries);
  const open = entries.filter((e) => e.conflict);
  return open.length ? open.map((c) => <Conflict key={c.id} c={c} />) : null;
}

/* ---- the one suggestion ---- */

const GONE_KEY = 'nvx.ancile.suggest.dismissed';
const later = new Set<string>();

function dismissed(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(GONE_KEY) ?? '[]') as unknown;
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

/** How often each setting was changed in the last week, by its preference path. */
function touchedThisWeek(entries: LocalChange[]): Record<string, number> {
  const since = Date.now() - 7 * 24 * 3600_000;
  const out: Record<string, number> = {};
  for (const e of entries)
    if (Date.parse(e.at) >= since && !e.undoes && e.author.kind === 'you')
      out[e.path] = (out[e.path] ?? 0) + 1;
  return out;
}

/** The battery reading, where the browser gives one. Nothing is measured where it does not. */
function useOnBattery(): boolean | undefined {
  const [on, setOn] = useState<boolean | undefined>(undefined);
  useEffect(() => {
    const nav = navigator as Navigator & {
      getBattery?: () => Promise<{ charging: boolean; addEventListener: (t: string, f: () => void) => void }>;
    };
    let live = true;
    nav
      .getBattery?.()
      .then((b) => {
        if (!live) return;
        const read = () => setOn(!b.charging);
        read();
        b.addEventListener('chargingchange', read);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, []);
  return on;
}

export function Suggestion() {
  const effects = usePrefs((s) => s.prefs.advanced.performance);
  const entries = useChangeLog((s) => s.entries);
  const onBattery = useOnBattery();
  const [, bump] = useState(0);
  const measured: Measured = {
    onBattery,
    slowFrames: slowFramesToday(),
    effects,
    touched: touchedThisWeek(entries),
    dismissed: [...dismissed(), ...later],
  };
  const s: SuggestionT | null = pickSuggestion(measured);
  if (!s) return null;
  const leaves = prefLeaves(usePrefs.getState().prefs);
  if (JSON.stringify(leaves[s.set.path]) === JSON.stringify(s.set.value)) return null;
  return (
    <div className="rc-slim" data-state="suggestion" role="group" aria-label="A suggestion">
      <Icon name="info" size={14} />
      <div className="rc-slim__text">{s.why}</div>
      <div className="rc-slim__actions">
        <Button
          type="button"
          variant="primary"
          size="sm"
          onClick={() => {
            const [g, k] = s.set.path.split('.') as [never, string];
            usePrefs.getState().set(g, { [k]: s.set.value } as never, { via: 'suggestion' });
            later.add(s.id);
            bump((n) => n + 1);
          }}
        >
          {s.yes}
        </Button>
        <Button
          type="button"
          variant="link-quiet"
          onClick={() => {
            later.add(s.id);
            bump((n) => n + 1);
          }}
        >
          Not now
        </Button>
        <IconButton
          type="button"
          size="sm"
          label="Don’t suggest this again"
          onClick={() => {
            try {
              localStorage.setItem(GONE_KEY, JSON.stringify([...dismissed(), s.id]));
            } catch {
              /* blocked: it stays away for this session */
            }
            later.add(s.id);
            bump((n) => n + 1);
          }}
        >
          <Icon name="close" size={14} />
        </IconButton>
      </div>
    </div>
  );
}
