/**
 * ------------------------------------------------------------------
 *  Title    |  Changing an entry's state, in the file
 *  Ref      |  ROADMAP 0.2.0 M10 · DESIGN.md §6.2
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  The edits that settle how sure we are of an entry:
 *           |  stamp the states on files that have none (migration),
 *           |  set one entry's state, and answer "which of these two
 *           |  holds?". Kept apart from git and the service, like
 *           |  entries.ts, so each rule can be tested alone.
 *  How      |  Pure functions over a parsed file. Every one changes
 *           |  trailers only: the words of every entry read back the
 *           |  same (verifyStateWrite), and an entry that is not
 *           |  touched keeps its bytes. Nothing is replaced silently:
 *           |  a replaced entry is struck through in "Superseded" with
 *           |  a link to what replaced it, a refuted one stays where
 *           |  it was with a link to what it lost to.
 *  Note     |  Links are by key and stay inside one file. A pair in
 *           |  two files is settled by moving one next to the other.
 * ------------------------------------------------------------------
 */

import { AncileError, type MemoryLink, type MemoryState } from '@nvx/contracts';
import {
  type EntryBlock,
  type EntryMeta,
  entryIndex,
  type MemoryDoc,
  parseMemory,
  rewriteEntryAt,
  supersedeEntry,
} from './format';
import { applyPatch, parseLinks, statePatch } from './states';

const fail = (code: string, title: string, hint: string, status = 422) =>
  new AncileError({ code, title, hint, status, errorClass: 'permanent' });

export const notEntry = () =>
  fail(
    'memory.entry_not_found',
    'That entry is no longer in this file',
    'It was changed or removed in the file. Reload it.',
    404,
  );

const entryOf = (doc: MemoryDoc, key: string, occurrence: number): { at: number; e: EntryBlock } | null => {
  const at = entryIndex(doc, key, occurrence);
  const e = at < 0 ? undefined : (doc.blocks[at] as EntryBlock);
  return e ? { at, e } : null;
};

/** Rewrite one entry's trailer; the words stay byte for byte. A key that was derived becomes the `m:` key. */
function withMeta(doc: MemoryDoc, at: number, patch: EntryMeta): MemoryDoc {
  const e = doc.blocks[at] as EntryBlock;
  const meta = applyPatch({ ...e.meta, m: e.meta.m ?? e.key }, patch);
  return rewriteEntryAt(doc, at, e.text, meta);
}

/**
 * Migration: every entry with no state written is stamped confirmed, "you said it". An entry that
 * is already stamped, or is an earlier belief, is left alone. Returns the same doc when nothing is to do.
 */
export function stampStates(doc: MemoryDoc): { doc: MemoryDoc; stamped: number } {
  let next = doc;
  let stamped = 0;
  for (let i = 0; i < next.blocks.length; i++) {
    const b = next.blocks[i] as EntryBlock | { kind: 'raw' };
    if (b.kind !== 'entry' || b.superseded || b.meta.st !== undefined) continue;
    // A person's own words (by:you) were said by them; everything already in the files was theirs to keep.
    next = withMeta(next, i, statePatch({ state: 'confirmed', label: 'you' }));
    stamped++;
  }
  return { doc: next, stamped };
}

/** The links of an entry with one pair removed (both kinds of link to `key`, or just one kind). */
const without = (links: readonly MemoryLink[], key: string, kind?: MemoryLink['kind']): MemoryLink[] =>
  links.filter((l) => !(l.key === key && (kind === undefined || l.kind === kind)));

const withLink = (links: readonly MemoryLink[], link: MemoryLink): MemoryLink[] =>
  links.some((l) => l.kind === link.kind && l.key === link.key) ? [...links] : [...links, link];

export interface SetStateInput {
  key: string;
  occurrence: number;
  state: Exclude<MemoryState, 'suggested' | 'observed'>;
  /** The other entry: disputed (it contradicts), superseded (it replaces this one). */
  against?: string;
  validTo?: string | null;
  validFrom?: string | null;
  today: string;
}

/**
 * The person settles one entry.
 *  - confirmed: they say it holds; the reason and any dispute with another entry are cleared.
 *  - disputed (with `against`): both entries now say they contradict each other, until someone chooses.
 *  - stale / refuted: kept in place, out of every request.
 *  - superseded (with `against`): the other entry replaces this one; this one moves to "Superseded".
 */
export function setState(doc: MemoryDoc, input: SetStateInput): MemoryDoc {
  const hit = entryOf(doc, input.key, input.occurrence);
  if (!hit) throw notEntry();
  if (hit.e.superseded)
    throw fail(
      'memory.superseded_entry',
      'An earlier belief is kept as it was',
      'Remove it, or edit the entry that replaced it.',
      409,
    );
  const own = hit.e.meta.m ?? hit.e.key;
  const other = input.against ? entryOf(doc, input.against, 0) : null;
  if (input.against && (!other || other.e === hit.e)) throw notEntry();
  const mine = parseLinks(hit.e.meta.ln);

  if (input.state === 'superseded') {
    if (!other)
      throw fail(
        'memory.invalid_entry',
        'Say which entry replaces it',
        'A replaced entry points at the entry that replaces it.',
      );
    // The replacing entry says so, then the old one moves to Superseded, struck, pointing at it.
    const newKey = other.e.meta.m ?? other.e.key;
    let next = withMeta(doc, other.at, {
      ...statePatch({
        links: withLink(without(parseLinks(other.e.meta.ln), own, 'contradicts'), {
          kind: 'replaces',
          key: own,
        }),
      }),
    });
    if (!other.e.meta.st || other.e.meta.st === 'suggested' || other.e.meta.st === 'disputed')
      next = withMeta(next, entryIndex(next, other.e.key, 0), statePatch({ state: 'confirmed', why: null }));
    return supersedeEntry(next, hit.e.key, newKey, input.today);
  }

  if (input.state === 'disputed') {
    if (!other)
      throw fail(
        'memory.invalid_entry',
        'Say which entry it contradicts',
        'A disputed entry points at the entry it disagrees with.',
      );
    const otherKey = other.e.meta.m ?? other.e.key;
    let next = withMeta(
      doc,
      hit.at,
      statePatch({
        state: 'disputed',
        why: null,
        links: withLink(mine, { kind: 'contradicts', key: otherKey }),
      }),
    );
    next = withMeta(
      next,
      entryIndex(next, other.e.key, 0),
      statePatch({
        state: 'disputed',
        why: null,
        links: withLink(parseLinks(other.e.meta.ln), { kind: 'contradicts', key: own }),
      }),
    );
    return next;
  }

  if (input.state === 'confirmed') {
    // Confirming ends a dispute from this side only; the other entry keeps its own state until it is settled.
    const links = mine.filter((l) => l.kind !== 'contradicts');
    return withMeta(
      doc,
      hit.at,
      statePatch({
        state: 'confirmed',
        why: null,
        links,
        ...(input.validTo !== undefined && { validTo: input.validTo }),
        ...(input.validFrom !== undefined && { validFrom: input.validFrom }),
      }),
    );
  }

  return withMeta(
    doc,
    hit.at,
    statePatch({
      state: input.state,
      links: other ? withLink(mine, { kind: 'contradicts', key: other.e.meta.m ?? other.e.key }) : mine,
      ...(input.validTo !== undefined && { validTo: input.validTo }),
      ...(input.validFrom !== undefined && { validFrom: input.validFrom }),
    }),
  );
}

/**
 * The person was shown a new entry against an old one and chose.
 *  - new holds: the old one is superseded (struck, in "Superseded", pointing at the new one) and the new one is confirmed.
 *  - old holds: the new one is refuted (kept in place, linked to the one that held) and the old one is confirmed.
 */
export function resolvePair(
  doc: MemoryDoc,
  input: { key: string; occurrence: number; against: string; holds: 'new' | 'old'; today: string },
): MemoryDoc {
  const subject = entryOf(doc, input.key, input.occurrence);
  const other = entryOf(doc, input.against, 0);
  if (!subject) throw notEntry();
  if (!other || other.e === subject.e) throw notEntry();
  if (subject.e.superseded || other.e.superseded)
    throw fail(
      'memory.superseded_entry',
      'An earlier belief is kept as it was',
      'Remove it, or edit the entry that replaced it.',
      409,
    );
  const subjectKey = subject.e.meta.m ?? subject.e.key;
  const otherKey = other.e.meta.m ?? other.e.key;
  if (input.holds === 'new') {
    const next = withMeta(
      doc,
      subject.at,
      statePatch({
        state: 'confirmed',
        why: null,
        links: withLink(without(parseLinks(subject.e.meta.ln), otherKey), {
          kind: 'replaces',
          key: otherKey,
        }),
      }),
    );
    return supersedeEntry(next, other.e.key, subjectKey, input.today);
  }
  let next = withMeta(
    doc,
    subject.at,
    statePatch({
      state: 'refuted',
      why: null,
      links: withLink(without(parseLinks(subject.e.meta.ln), otherKey), {
        kind: 'contradicts',
        key: otherKey,
      }),
    }),
  );
  next = withMeta(
    next,
    entryIndex(next, other.e.key, 0),
    statePatch({
      state: 'confirmed',
      why: null,
      links: without(parseLinks(other.e.meta.ln), subjectKey, 'contradicts'),
    }),
  );
  return next;
}

/** Whether the written file is the same words as `before`, in the same entries, with only trailers changed. */
export function verifyStateWrite(before: MemoryDoc, written: string): void {
  const after = parseMemory(written);
  const sig = (d: MemoryDoc) =>
    d.blocks
      .filter((b): b is EntryBlock => b.kind === 'entry')
      .map((e) => `${e.key}\u0000${e.text}`)
      .sort();
  const a = sig(before);
  const b = sig(after);
  if (after.frontMatterRaw !== before.frontMatterRaw || a.length !== b.length || a.some((x, i) => x !== b[i]))
    throw fail(
      'memory.invalid_entry',
      'That would have changed more than the one entry',
      'Nothing was saved. If the wording has odd characters in it, simplify it and try again.',
    );
}
