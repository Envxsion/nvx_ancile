/**
 * ------------------------------------------------------------------
 *  Title    |  How sure, how current: an entry's state mark
 *  Ref      |  ROADMAP 0.2.0 M10 · AC1 · DESIGN.md §6.2
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  A confirmed entry shows nothing new. Any other state
 *           |  shows a small mark with a SHAPE as well as a colour
 *           |  (so it reads without colour), and, under the words,
 *           |  why and what it is up against, with the buttons that
 *           |  settle it.
 *  How      |  StateMark is the glyph. StateNote is the line under an
 *           |  entry: reason, the entry it contradicts (both shown),
 *           |  and Confirm / Still true / Not true / Keep this one /
 *           |  Keep the other. Calls carry the wording the person saw,
 *           |  like every entry call (api.ts).
 *  Note     |  Shapes: suggested = dashed ring, observed = ring,
 *           |  disputed = diamond, stale = hollow square, refuted =
 *           |  ring with a bar, superseded = a bar. Colour only adds:
 *           |  warning tokens for disputed and stale, never violet.
 * ------------------------------------------------------------------
 */

import { Button } from '@nvx/aperture';
import type { MemoryEntryView, MemoryFileContent, MemorySourceLabel, MemoryState } from '@nvx/contracts';
import { useState } from 'react';
import { type EntryOutcome, entryTarget, resolveEntry, setEntryState } from './api';

export const STATE_WORDS: Record<MemoryState, string> = {
  suggested: 'Suggested, not confirmed',
  observed: 'Observed, not confirmed',
  confirmed: 'Confirmed',
  disputed: 'Disputed',
  stale: 'May be out of date',
  superseded: 'Replaced',
  refuted: 'Not true',
};

export const SOURCE_WORDS: Record<MemorySourceLabel, string> = {
  you: 'You said it',
  observed: 'Observed',
  inferred: 'Inferred',
};

/** Disputed and stale entries are the ones that want a person to look. */
export const needsLook = (e: Pick<MemoryEntryView, 'state' | 'superseded'>) =>
  !e.superseded && (e.state === 'disputed' || e.state === 'stale');

/** The shapes, 12 by 12. Each differs in outline, not only in colour. */
function Glyph({ state }: { state: MemoryState }) {
  const common = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.6 } as const;
  switch (state) {
    case 'suggested':
      return <circle cx="6" cy="6" r="4" {...common} strokeDasharray="2 2" />;
    case 'observed':
      return <circle cx="6" cy="6" r="4" {...common} />;
    case 'disputed':
      return (
        <path d="M6 1.2 10.8 6 6 10.8 1.2 6z" fill="currentColor" stroke="currentColor" strokeWidth="1" />
      );
    case 'stale':
      return <rect x="2" y="2" width="8" height="8" rx="1" {...common} />;
    case 'refuted':
      return (
        <>
          <circle cx="6" cy="6" r="4.2" {...common} />
          <path d="M3.6 8.4 8.4 3.6" {...common} />
        </>
      );
    case 'superseded':
      return <path d="M2 6h8" {...common} strokeWidth={2} />;
    default:
      return null;
  }
}

export function StateMark({ state, reason }: { state: MemoryState; reason?: string | null }) {
  if (state === 'confirmed') return null;
  const words = reason ? `${STATE_WORDS[state]}. ${reason}` : STATE_WORDS[state];
  return (
    <span className="mem-state" data-state={state} role="img" aria-label={words} title={words}>
      <svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true" focusable="false">
        <Glyph state={state} />
      </svg>
    </span>
  );
}

/** What the person can do about it, and why it needs doing. Nothing for a confirmed entry. */
export function StateNote({
  e,
  file,
  onDone,
}: {
  e: MemoryEntryView;
  file: Pick<MemoryFileContent, 'path' | 'version' | 'entries'>;
  onDone?: (o: EntryOutcome) => void;
}) {
  const [busy, setBusy] = useState(false);
  if (e.state === 'confirmed' || e.superseded) return null;
  const target = () => entryTarget(file, e);
  const against = e.links
    .filter((l) => l.kind === 'contradicts')
    .map((l) => file.entries.find((o) => o.key === l.key && !o.superseded))
    .filter((o): o is MemoryEntryView => !!o);

  const run = async (p: Promise<EntryOutcome>) => {
    setBusy(true);
    const o = await p;
    setBusy(false);
    onDone?.(o);
  };
  const btn = (label: string, go: () => Promise<EntryOutcome>) => (
    <Button type="button" variant="quiet" disabled={busy} onClick={() => void run(go())}>
      {label}
    </Button>
  );

  return (
    <div className="mem-state-note" data-state={e.state}>
      <p className="mem-state-note__why">
        <strong>{STATE_WORDS[e.state]}.</strong> {e.state_reason ?? ''}
        {e.cites ? (
          <>
            {' '}
            <span className="mute">
              Cites <code data-num>{e.cites.path}</code>.
            </span>
          </>
        ) : null}
        {e.valid_to && e.state !== 'stale' ? <span className="mute"> True until {e.valid_to}.</span> : null}
      </p>
      {e.state === 'disputed'
        ? against.map((o) => (
            <div key={o.key} className="mem-state-note__pair">
              <p className="mem-state-note__other">
                <span className="mute">Contradicts</span> {o.text}
              </p>
              <span className="mem-state-note__actions">
                {btn('Keep this one', () => resolveEntry(target(), o.key, 'new'))}
                {btn('Keep the other', () => resolveEntry(target(), o.key, 'old'))}
              </span>
            </div>
          ))
        : null}
      {e.state === 'disputed' && against.length === 0 ? (
        <span className="mem-state-note__actions">
          {btn('Confirm', () => setEntryState(target(), 'confirmed'))}
        </span>
      ) : null}
      {e.state === 'stale' ? (
        <span className="mem-state-note__actions">
          {btn('Still true', () => setEntryState(target(), 'confirmed'))}
          {btn('Not true', () => setEntryState(target(), 'refuted'))}
        </span>
      ) : null}
      {e.state === 'suggested' || e.state === 'observed' ? (
        <span className="mem-state-note__actions">
          {btn('Confirm', () => setEntryState(target(), 'confirmed'))}
          {btn('Not true', () => setEntryState(target(), 'refuted'))}
        </span>
      ) : null}
      {e.state === 'refuted' ? (
        <span className="mem-state-note__actions">
          {btn('Mark as true', () => setEntryState(target(), 'confirmed'))}
        </span>
      ) : null}
    </div>
  );
}
