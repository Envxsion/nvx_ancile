/**
 * ------------------------------------------------------------------
 *  Title    |  What a chip's popover and menu hold
 *  Ref      |  CX1 §3 · ST1 §5.9 · CX1b
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The words and rows every chip shares, so the model,
 *           |  effort, thinking and scope chips and the quick
 *           |  settings panel say the same things in the same order:
 *           |  the scope of the value in words, Make default, Open in
 *           |  Settings, and on right-click Why this value, Reset to
 *           |  default, Set for this notebook and Open in Settings.
 *  How      |  Pure functions over a row's few facts (contracts/
 *           |  chips.ts) and plain values. `rights` is the one answer
 *           |  to "may this window change this row?": the paired
 *           |  window may change anything; elsewhere privacy and
 *           |  safety rows are read-only, with the reason on hover. A
 *           |  chip never opens a new way to write a setting.
 *  Note     |  Nothing here stores a value, and nothing here loads
 *           |  the settings registry: the composer's chips use it in
 *           |  the first download. The host reads the row (or the
 *           |  thread's own value) and passes it in.
 * ------------------------------------------------------------------
 */

import { type ChipDef, type ChipRow, mayChange, scopeWords } from '@nvx/contracts/chips';
import type { MenuEntry } from '../ui/Menu';

export const READ_ONLY_REASON =
  'Privacy and safety settings change only in the Ancile window, so this stays as it is here.';

export interface Rights {
  canWrite: boolean;
  /** Why it is read-only; absent when it can be changed. */
  reason?: string;
}

/** May this window change the row? Normal rows: yes. Privacy and safety rows: only the paired window. */
export function rights(row: Pick<ChipRow, 'risk'>, fromWindow: boolean): Rights {
  return mayChange(row.risk, fromWindow) ? { canWrite: true } : { canWrite: false, reason: READ_ONLY_REASON };
}

export interface ChipFacts {
  /** The row the chip is a view of. */
  entry: Pick<ChipRow, 'risk' | 'allows'>;
  /** Where the value on show lives. */
  scope: 'thread' | 'notebook' | 'everywhere' | 'device';
  /** The value on show, in words ("High"). */
  valueWords: string;
  /** The chip's own definition, when it is one of the four. */
  chip?: ChipDef | null;
  /** The value differs from the default it would make (so Make default has something to do). */
  differs: boolean;
  /** May this window change the row. */
  rights: Rights;
}

/** The rows at the foot of a chip's popover: where the value lives, then what to do about it. */
export function footItems(
  f: ChipFacts,
  run: { makeDefault?: () => void; openSettings: () => void },
): MenuEntry[] {
  const items: MenuEntry[] = [{ kind: 'separator' }, { kind: 'label', label: scopeWords(f.scope) }];
  if (f.chip?.makeDefault && run.makeDefault && f.differs)
    items.push({
      label: `Make ${f.valueWords.toLowerCase()} the default`,
      icon: 'check',
      onSelect: run.makeDefault,
    });
  items.push({ label: 'Open in Settings', icon: 'settings', onSelect: run.openSettings });
  return items;
}

/** The lines of why a value is what it is: who set it and when, or that nothing has changed it. */
export function whyLine(o: {
  valueWords: string;
  /** Where the value lives. */
  scope: ChipFacts['scope'];
  /** The latest change, in words ("you, 12 min ago, from the quick controls"); absent: not known. */
  latest?: string | undefined;
  defaultWords: string;
  changed: boolean;
}): string[] {
  if (!o.changed) return [`${o.valueWords} is the default.`];
  const here = o.scope === 'thread' ? ' for this thread' : o.scope === 'notebook' ? ' for this notebook' : '';
  const lines = [o.latest ? `Set by ${o.latest}.` : `You chose ${o.valueWords}${here}.`];
  lines.push(`The default is ${o.defaultWords}.`);
  return lines;
}

/** The right-click menu of a chip or a quick control (CX1 §3). */
export function contextItems(
  f: ChipFacts & { changed: boolean; defaultWords: string; latest?: string | undefined },
  run: {
    /** Absent: the row has no reset here (a scope is reset in its own editor). */
    reset?: (() => void) | undefined;
    openSettings: () => void;
    /** Present when the row allows its own value per notebook and there is a notebook open. */
    setForNotebook?: (() => void) | undefined;
    /** Why Set for this notebook is off (Pro, or no notebook open). */
    notebookReason?: string | undefined;
  },
): MenuEntry[] {
  const why = whyLine({
    valueWords: f.valueWords,
    scope: f.scope,
    latest: f.latest,
    defaultWords: f.defaultWords,
    changed: f.changed,
  });
  const items: MenuEntry[] = [
    {
      kind: 'sub',
      label: 'Why this value',
      icon: 'why',
      items: why.map((label) => ({ kind: 'label' as const, label })),
    },
    {
      label: 'Reset to default',
      icon: 'undo',
      // A read-only row can't be reset from here either: the reset is a write.
      disabled: !f.changed || !f.rights.canWrite || !run.reset,
      onSelect: () => run.reset?.(),
    },
  ];
  if (f.entry.allows.includes('notebook'))
    items.push({
      label: 'Set for this notebook',
      icon: 'notebook',
      disabled: !run.setForNotebook || !f.rights.canWrite,
      // A word or two on why it is off: "Pro", or "No notebook open".
      ...(!run.setForNotebook && run.notebookReason && { detail: run.notebookReason }),
      onSelect: () => run.setForNotebook?.(),
    });
  items.push({ label: 'Open in Settings', icon: 'settings', onSelect: run.openSettings });
  if (!f.rights.canWrite && f.rights.reason)
    items.push({ kind: 'separator' }, { kind: 'label', label: f.rights.reason });
  return items;
}
