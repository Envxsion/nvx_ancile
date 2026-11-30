/**
 * ------------------------------------------------------------------
 *  Title    |  Memory states, source labels and links
 *  Ref      |  DESIGN.md §6.2 · ROADMAP 0.2.0 M10 · M11 · HI1
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  How sure, how current, and what contradicts what, for
 *           |  each entry: a state, a source label, links to other
 *           |  entries, optional valid-from and valid-to dates, and
 *           |  the file an entry cites with the hash it had.
 *  How      |  Pure. All of it lives in the entry's own trailer, so
 *           |  git history carries it and there is no table:
 *           |
 *           |    <!-- m:k1 st:disputed sl:you ln:c:k2,r:k0 vf:2026-01-01
 *           |         vt:2026-12-31 fp:src%2Fa.ts fh:9f2c.. why:file_changed -->
 *           |
 *           |  An entry with no `st` is read as confirmed, "you said
 *           |  it": the migration writes that down once, in one commit.
 *  Note     |  A tool, a source or a model can only ever propose, so
 *           |  `startingState` never returns confirmed for them. Stale,
 *           |  refuted and superseded entries are never injected;
 *           |  a disputed one goes in only with its contradiction.
 * ------------------------------------------------------------------
 */

import type { MemoryLink, MemoryLinkKind, MemorySourceLabel, MemoryState } from '@nvx/contracts';
import type { EntryMeta } from './format';

export type { MemoryLink, MemoryLinkKind, MemorySourceLabel, MemoryState };

export const STATES: readonly MemoryState[] = [
  'suggested',
  'observed',
  'confirmed',
  'disputed',
  'stale',
  'superseded',
  'refuted',
];
const LABELS: readonly MemorySourceLabel[] = ['you', 'observed', 'inferred'];
const LINK_CODE: Record<string, MemoryLinkKind> = { s: 'supports', c: 'contradicts', r: 'replaces' };
const CODE_OF: Record<MemoryLinkKind, string> = { supports: 's', contradicts: 'c', replaces: 'r' };

/** The trailer keys this module owns, in the order they are written (format.ts formatTrailer). */
export const STATE_KEYS = ['st', 'sl', 'ln', 'vf', 'vt', 'fp', 'fh', 'why'] as const;

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const str = (v: unknown) => (typeof v === 'string' && v !== '' ? v : undefined);

export function parseLinks(raw: unknown): MemoryLink[] {
  const s = str(raw);
  if (!s) return [];
  const out: MemoryLink[] = [];
  for (const part of s.split(',')) {
    const i = part.indexOf(':');
    const kind = LINK_CODE[part.slice(0, i)];
    const key = part.slice(i + 1);
    if (i > 0 && kind && key && !out.some((l) => l.kind === kind && l.key === key)) out.push({ kind, key });
  }
  return out;
}

export function formatLinks(links: readonly MemoryLink[]): string | undefined {
  return links.length ? links.map((l) => `${CODE_OF[l.kind]}:${l.key}`).join(',') : undefined;
}

export type CiteRef = { path: string; hash: string };

export interface EntryStatus {
  /** What is written (or implied) in the file. */
  state: MemoryState;
  /** What it counts as today: a passed valid-to date, or a valid-from in the future, reads as stale. */
  effective: MemoryState;
  reason: string | null;
  label: MemorySourceLabel;
  links: MemoryLink[];
  validFrom: string | null;
  validTo: string | null;
  cites: CiteRef | null;
}

const REASONS: Record<string, string> = {
  file_changed: 'The file changed since this was written.',
  file_deleted: 'The file this cites was deleted.',
  expired: 'It was only true until a date that has passed.',
  not_yet: 'It is not true until a later date.',
};

/** A day (YYYY-MM-DD) in the local calendar of the clock given. */
export const dayOf = (d: Date) => d.toISOString().slice(0, 10);

export function statusOf(e: { meta?: EntryMeta; superseded: boolean }, now: Date = new Date()): EntryStatus {
  const m = e.meta ?? {};
  const written = STATES.find((s) => s === m.st);
  const links = parseLinks(m.ln);
  const validFrom = str(m.vf) && DAY.test(m.vf as string) ? (m.vf as string) : null;
  const validTo = str(m.vt) && DAY.test(m.vt as string) ? (m.vt as string) : null;
  const fp = str(m.fp);
  const fh = str(m.fh);
  let cites: CiteRef | null = null;
  if (fp && fh) {
    try {
      cites = { path: decodeURIComponent(fp), hash: fh };
    } catch {
      cites = null;
    }
  }
  // A replaced entry is superseded however it got there (struck, in the Superseded section, or superseded_by).
  const state: MemoryState = e.superseded ? 'superseded' : (written ?? 'confirmed');
  const label = LABELS.find((l) => l === m.sl) ?? 'you';
  const today = dayOf(now);
  let effective = state;
  let reason: string | null = REASONS[str(m.why) ?? ''] ?? null;
  // Dates only age an entry that was still believed; they never revive a refuted one.
  if (state !== 'superseded' && state !== 'refuted' && state !== 'stale') {
    if (validTo && validTo < today) {
      effective = 'stale';
      reason = REASONS.expired as string;
    } else if (validFrom && validFrom > today) {
      effective = 'stale';
      reason = REASONS.not_yet as string;
    }
  }
  if (effective === 'stale' && !reason)
    reason = 'It may be out of date. Look at it and confirm it, or take it out.';
  if (effective === 'disputed' && !reason) reason = 'Another entry contradicts this one. Choose which holds.';
  if (effective === 'refuted' && !reason) reason = 'You said this is not true.';
  return { state, effective, reason, label, links, validFrom, validTo, cites };
}

/** Whether an entry may go into a request at all (before its contradiction note, for a disputed one). */
export const injectable = (s: EntryStatus): boolean =>
  s.effective !== 'stale' && s.effective !== 'refuted' && s.effective !== 'superseded';

/**
 * Who is writing decides what an entry may start as. Only a person confirms; a tool, a source or a
 * model that claims `confirmed` gets `suggested`. The person's own explicit words are confirmed.
 */
export type Origin = 'person' | 'person_approved' | 'detected' | 'tool' | 'source' | 'model';

export function startingState(
  origin: Origin,
  claimed?: MemoryState,
  provenance?: string,
): { state: MemoryState; label: MemorySourceLabel } {
  switch (origin) {
    case 'person':
      return { state: 'confirmed', label: 'you' };
    case 'detected':
      // Seen in the person's own words without being asked: kept, but not yet theirs to the letter.
      return { state: 'observed', label: provenance === 'user_message' ? 'you' : 'observed' };
    case 'person_approved':
      // They looked at it and said yes. The label still says where the words came from.
      return {
        state: 'confirmed',
        label: provenance === 'user_message' ? 'you' : provenance === 'run_outcome' ? 'observed' : 'inferred',
      };
    case 'tool':
    case 'source':
      return { state: claimed === 'observed' ? 'observed' : 'suggested', label: 'observed' };
    default:
      return { state: claimed === 'observed' ? 'observed' : 'suggested', label: 'inferred' };
  }
}

/** The patch to a trailer for a state change. Undefined removes a key. */
export function statePatch(p: {
  state?: MemoryState;
  label?: MemorySourceLabel;
  links?: readonly MemoryLink[];
  validFrom?: string | null;
  validTo?: string | null;
  cites?: CiteRef | null;
  why?: string | null;
}): EntryMeta {
  const out: EntryMeta = {};
  if (p.state !== undefined) out.st = p.state;
  if (p.label !== undefined) out.sl = p.label;
  if (p.links !== undefined) out.ln = formatLinks(p.links);
  if (p.validFrom !== undefined) out.vf = p.validFrom ?? undefined;
  if (p.validTo !== undefined) out.vt = p.validTo ?? undefined;
  if (p.cites !== undefined) {
    out.fp = p.cites ? encodeURIComponent(p.cites.path) : undefined;
    out.fh = p.cites?.hash;
  }
  if (p.why !== undefined) out.why = p.why ?? undefined;
  return out;
}

/** Remove keys set to undefined, so a patch can clear a field. */
export function applyPatch(meta: EntryMeta, patch: EntryMeta): EntryMeta {
  const next: EntryMeta = { ...meta };
  for (const [k, v] of Object.entries(patch)) {
    if (v === undefined) delete next[k];
    else next[k] = v;
  }
  return next;
}

/** One line for the model beside a disputed entry: what it is up against. */
export function contradictionNote(
  e: { links: readonly MemoryLink[] },
  lookup: (key: string) => string | undefined,
): string | null {
  const against = e.links
    .filter((l) => l.kind === 'contradicts')
    .map((l) => lookup(l.key))
    .filter((t): t is string => !!t);
  if (!against.length) return null;
  return `disputed: contradicted by "${against.map((t) => t.replace(/\s+/g, ' ').slice(0, 160)).join('" and "')}"`;
}
