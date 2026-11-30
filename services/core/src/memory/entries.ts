/**
 * ------------------------------------------------------------------
 *  Title    |  One memory entry, by hand
 *  Ref      |  DESIGN.md §6.2, §6.4 · docs/memory.md · ROADMAP 0.2.0 M6
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  The rules for editing, moving or removing one entry,
 *           |  kept apart from git and from the service so each can
 *           |  be tested on its own: what a person may write, what a
 *           |  write may change, and what a clash looks like.
 *  How      |  Pure functions over a parsed file (format.ts). The
 *           |  service runs them inside the repository's write queue,
 *           |  on the file as it is when its turn comes, so the check
 *           |  "did this entry change since you looked?" cannot race.
 *           |  verifyWrite re-reads what is about to be written and
 *           |  refuses it unless exactly the intended entry changed.
 *  Note     |  A person's words are refused when they cannot be kept
 *           |  as written (empty, over the limit, comment markers),
 *           |  never cut: cleanEntry's 600 is for model text.
 * ------------------------------------------------------------------
 */

import { AncileError, ENTRY_MAX_CHARS } from '@nvx/contracts';
import { type EntryBlock, type MemoryDoc, parseMemory } from './format';

const invalid = (title: string, hint: string, context?: Record<string, unknown>) =>
  new AncileError({
    code: 'memory.invalid_entry',
    title,
    hint,
    status: 422,
    errorClass: 'permanent',
    ...(context && { context }),
  });

/**
 * What a person typed, as the entry that is written: one idea, lines trimmed, blank lines gone,
 * a pasted bullet marker dropped. Throws `memory.invalid_entry` for what cannot be kept as written.
 */
export function normaliseEntryText(raw: string): string {
  const lines = raw
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines[0]) lines[0] = lines[0].replace(/^[-*]\s+/, '');
  const text = lines.join('\n').trim();
  if (!text) throw invalid("An entry can't be empty", 'Write the entry, or remove it instead.');
  if (text.length > ENTRY_MAX_CHARS)
    throw invalid(
      'That entry is too long',
      `An entry can be up to ${ENTRY_MAX_CHARS.toLocaleString('en-GB')} characters and this one is ${text.length.toLocaleString('en-GB')}. Split it into two entries.`,
      { max: ENTRY_MAX_CHARS, length: text.length },
    );
  if (/<!--|-->/.test(text))
    throw invalid(
      'That entry has comment markers in it',
      'Take out <!-- and -->. NVX Ancile keeps its own notes inside them.',
    );
  if (/^~~[\s\S]*~~$/.test(text))
    throw invalid(
      "An entry can't start and end with ~~",
      'Struck-through lines are earlier beliefs. Edit the entry that replaced it instead.',
    );
  return text;
}

/** The heading an entry goes under in a file of this kind when it has no better one; null for other files. */
export function sectionForPath(path: string): string | null {
  if (path === 'USER.md') return 'Preferences';
  if (path === 'AGENTS.md') return 'Rules';
  if (path.startsWith('PROJECTS/')) return 'Decisions';
  if (path.startsWith('FAILURES/')) return 'Lessons';
  if (path.startsWith('STANDARDS/')) return 'Standards';
  if (path.startsWith('MODELS/')) return 'Quirks';
  return null;
}

/** Who can read a file's entries, narrowest first. A deleted notebook's file counts as private. */
export type Reach = 'private' | 'notebook' | 'everywhere';

/** Moving from one file to another shares the entry more widely when it leaves a private notebook. */
export const widens = (from: Reach, fromPath: string, toPath: string): boolean =>
  from === 'private' && fromPath !== toPath;

/**
 * What the write has to look like once it is made: one entry rewritten, one removed, or one added.
 * Everything else in the file must read back the same.
 */
export type Expect =
  | { kind: 'rewrite'; index: number; key: string; text: string }
  | { kind: 'remove'; index: number }
  | { kind: 'add'; key: string; text: string };

const sig = (e: EntryBlock) => `${e.key}\u0000${e.text}\u0000${e.superseded ? 1 : 0}\u0000${e.section ?? ''}`;

const entriesIn = (d: MemoryDoc) => d.blocks.filter((b): b is EntryBlock => b.kind === 'entry');

/**
 * Read back what is about to be written. A write that would change more than the one entry asked
 * for, or read back differently from what the person wrote, is refused before it touches the disk.
 */
export function verifyWrite(before: MemoryDoc, written: string, expect: Expect): void {
  const after = parseMemory(written);
  const refuse = () =>
    invalid(
      'That would have changed more than the one entry',
      'Nothing was saved. If the wording has odd characters in it, simplify it and try again.',
    );
  if (after.frontMatterRaw !== before.frontMatterRaw) throw refuse();
  if (expect.kind === 'rewrite') {
    if (after.blocks.length !== before.blocks.length) throw refuse();
    for (let i = 0; i < before.blocks.length; i++) {
      const a = after.blocks[i];
      const b = before.blocks[i];
      if (i === expect.index) {
        if (a?.kind !== 'entry' || a.key !== expect.key || a.text !== expect.text || a.superseded)
          throw refuse();
      } else if (a?.raw !== b?.raw) throw refuse();
    }
    return;
  }
  if (expect.kind === 'remove') {
    if (after.blocks.length !== before.blocks.length - 1) throw refuse();
    const kept = before.blocks.filter((_, i) => i !== expect.index);
    for (let i = 0; i < kept.length; i++) if (after.blocks[i]?.raw !== kept[i]?.raw) throw refuse();
    return;
  }
  const was = entriesIn(before).map(sig);
  const now = entriesIn(after).map(sig);
  const added = now.filter((s) => {
    const at = was.indexOf(s);
    if (at < 0) return true;
    was.splice(at, 1);
    return false;
  });
  const found = entriesIn(after).find((e) => e.key === expect.key && e.text === expect.text && !e.superseded);
  if (was.length !== 0 || added.length !== 1 || !found) throw refuse();
}

/**
 * One entry is not what the person (or the suggestion) saw. Thrown inside the write queue, where
 * the file is read, so the service can answer with both wordings. `now` is null when the entry is gone.
 */
export class EntryChanged extends Error {
  constructor(
    readonly info: {
      op: 'edit' | 'move' | 'delete' | 'proposal';
      path: string;
      key: string;
      occurrence: number;
      was: string;
      now: string | null;
      yours: string;
      /** The file's last commit and text when the clash was found. */
      version: string | null;
      content: string;
      /** For an edit that could not be merged: the entry's text with conflict markers. */
      markers: string;
    },
  ) {
    super(`Memory entry ${info.key} in ${info.path} changed since it was read`);
    this.name = 'EntryChanged';
  }
}
