/**
 * ------------------------------------------------------------------
 *  Title    |  Settings changes
 *  Ref      |  ST1 §5.2 and §9 (spec ST1)
 *  ID       |  contracts
 * ------------------------------------------------------------------
 *  Purpose  |  Every change to a setting is a typed command with its
 *           |  author, the surface it came from, the old and the new
 *           |  value, so each can be listed, explained and undone, and
 *           |  the same record serves Settings, the tray, the quick
 *           |  controls and Keystone.
 *  How      |  A SettingChange names the registry row it changed
 *           |  (`setting`), the leaf path it wrote (`path`) and who
 *           |  made it. A scope has one SettingsDocument of flat leaf
 *           |  values. Core keeps both in a local git store and
 *           |  answers GET /settings/registry, GET and PUT
 *           |  /settings/:scope, GET /settings/changes, POST
 *           |  /settings/changes/:id/undo and POST /settings/restore.
 *  Note     |  `setting.changed` on the bus carries no value (a custom
 *           |  CSS body is content). `canChange` is the one rule for
 *           |  who may write which risk class: privacy and safety rows
 *           |  are the paired browser's alone, and an agent, an
 *           |  extension or an automatic rule can never change them.
 * ------------------------------------------------------------------
 */
import { z } from 'zod';
import type { SettingEntry } from './settings-registry';

export const CHANGE_AUTHOR_KINDS = ['you', 'agent', 'extension', 'automatic', 'device'] as const;
export type ChangeAuthorKind = (typeof CHANGE_AUTHOR_KINDS)[number];

export const ChangeAuthor = z.object({
  kind: z.enum(CHANGE_AUTHOR_KINDS),
  /** The agent, extension, rule or other device, in words: "Inbox tidy", "Battery saver", "Laptop A". */
  name: z.string().max(120).optional(),
  /** The run an agent change belongs to. */
  run: z.string().max(120).optional(),
  /** For an automatic change that ends: what ends it, in words ("until you plug in"). */
  until: z.string().max(120).optional(),
});
export type ChangeAuthor = z.infer<typeof ChangeAuthor>;

export const SETTING_SCOPES = ['everywhere', 'device', 'notebook', 'thread'] as const;

/** A scope as written in an address: `everywhere`, `device`, `notebook:<id>`, `thread:<id>`. */
export const ScopeKey = z.string().regex(/^(everywhere|device|(notebook|thread):[A-Za-z0-9_-]{1,64})$/);
export type ScopeKey = z.infer<typeof ScopeKey>;

/** The surface a change came from, so Settings can say "from the thread chip". */
export const ChangeVia = z.string().min(1).max(60);

export const SettingChange = z.object({
  id: z.string(),
  /** ISO time. */
  at: z.string(),
  /** The registry row. */
  setting: z.string(),
  /** The Preferences leaf it wrote, for a row that is a preference. */
  path: z.string().nullable().default(null),
  scope: ScopeKey,
  author: ChangeAuthor,
  via: ChangeVia,
  /** The old and the new value. Absent when the row is content: the value is kept locally, never listed. */
  from: z.unknown().optional(),
  to: z.unknown().optional(),
  /** The window's own id for it (ChangeInput.client_id), so a window can match its pending change to the stored one. */
  client_id: z.string().nullable().default(null),
  /** The value is content, so `from` and `to` are not in this record. */
  redacted: z.boolean().default(false),
  /** This change is an undo of the one named. */
  undoes: z.string().nullable().default(null),
  /** The change that undid this one. */
  undone_by: z.string().nullable().default(null),
  /** An automatic change that will end (battery saver). It sits above your own choice and never replaces it. */
  temporary: z.boolean().default(false),
});
export type SettingChange = z.infer<typeof SettingChange>;

/** What a window sends for one change it made: Core assigns the id and checks the rest. */
export const ChangeInput = z.object({
  /** The window's own id for it, so a resend is not recorded twice. */
  client_id: z.string().min(1).max(80),
  at: z.string().optional(),
  setting: z.string().optional(),
  path: z.string(),
  from: z.unknown().optional(),
  to: z.unknown().optional(),
  author: ChangeAuthor.default({ kind: 'you' }),
  via: ChangeVia.default('settings'),
  undoes: z.string().nullable().default(null),
  temporary: z.boolean().default(false),
  /** Made while Core was away (ST1c): if a newer value was set elsewhere meanwhile, ask instead of overwriting it. */
  queued: z.boolean().optional(),
});
export type ChangeInput = z.infer<typeof ChangeInput>;

/** One scope's values: every leaf path to its value. Device values are only ever in the `device` document. */
export const SettingsDocument = z.object({
  scope: ScopeKey,
  /** Counts up with every write, so a stale writer is told. */
  rev: z.number().int().nonnegative(),
  at: z.string(),
  values: z.record(z.string(), z.unknown()),
  /** Set when the stored document was damaged and the last good copy is in use (ST1c, §5.4). */
  recovered: z
    .object({ copy_at: z.string().nullable(), found_at: z.string(), reason: z.string() })
    .optional(),
});
export type SettingsDocument = z.infer<typeof SettingsDocument>;

/**
 * `PUT /settings/:scope`. A window sends the whole document it now holds and the changes that made it
 * (`values` + `changes`); an agent or an extension sends only what it sets (`set`). Either way each
 * change is checked against the registry and written once.
 */
export const PutSettings = z.union([
  z.object({
    values: z.record(z.string(), z.unknown()),
    changes: z.array(ChangeInput).max(200).default([]),
    base_rev: z.number().int().nonnegative().optional(),
    /** A window's own id, for the `device` document. */
    device: z.string().max(80).optional(),
  }),
  z.object({
    set: z.record(z.string(), z.unknown()),
    author: ChangeAuthor,
    via: ChangeVia.default('api'),
    temporary: z.boolean().default(false),
  }),
]);
export type PutSettings = z.infer<typeof PutSettings>;

/** A change made while Core was away that meets a newer value set elsewhere: both are shown, you choose. */
export const SettingConflict = z.object({
  client_id: z.string(),
  setting: z.string(),
  path: z.string().nullable(),
  mine: z.unknown(),
  theirs: z.unknown(),
  theirs_at: z.string(),
  theirs_author: z.string(),
});
export type SettingConflict = z.infer<typeof SettingConflict>;

export const PutSettingsResult = z.object({
  doc: SettingsDocument,
  changes: z.array(SettingChange),
  /** Queued changes that were not applied because a newer value was set elsewhere: the person chooses (ST1c, §5.8). */
  conflicts: z.array(SettingConflict).optional(),
});
export type PutSettingsResult = z.infer<typeof PutSettingsResult>;

export const ChangesPage = z.object({
  changes: z.array(SettingChange),
  /** Pass as `before` for the next page; null at the end. */
  next: z.string().nullable(),
});
export type ChangesPage = z.infer<typeof ChangesPage>;

export const UndoResult = z.object({
  /** The change that undid it. */
  change: SettingChange,
  /** The document, when the value lives in Core. */
  doc: SettingsDocument.nullable(),
  /** For a device value Core cannot write: what the window writes now (and does not record again). */
  apply: z.object({ path: z.string(), value: z.unknown().optional() }).nullable(),
});
export type UndoResult = z.infer<typeof UndoResult>;

export const SettingsRestoreRequest = z.object({
  /** ISO time: the document as it was at the last change at or before this. */
  at: z.string(),
});
export type SettingsRestoreRequest = z.infer<typeof SettingsRestoreRequest>;

export const SettingsRestoreResult = z.object({
  doc: SettingsDocument,
  /** One change per setting that moved. */
  changes: z.array(SettingChange),
});
export type SettingsRestoreResult = z.infer<typeof SettingsRestoreResult>;

/** Whether an agent, an extension, an automatic rule or another device can write this row at all. */
export const AUTHOR_WRITES_RISK: Record<ChangeAuthorKind, boolean> = {
  you: true,
  agent: false,
  extension: false,
  automatic: false,
  device: false,
};

/**
 * Who may write a row (ST1 §8, GR9). Normal rows: anyone who is signed in. Privacy and safety rows:
 * you, from the paired browser; never an agent, an extension, an automatic rule or another device.
 */
export function canChange(
  entry: Pick<SettingEntry, 'risk'>,
  author: Pick<ChangeAuthor, 'kind'>,
  fromPairedBrowser: boolean,
): boolean {
  if (entry.risk === 'normal') return true;
  return AUTHOR_WRITES_RISK[author.kind] && fromPairedBrowser;
}

/** Content rows keep their values out of the list and the bus; the value stays in the local history. */
export function redactChange<T extends { from?: unknown; to?: unknown; redacted?: boolean }>(
  entry: Pick<SettingEntry, 'content'> | undefined,
  change: T,
): T {
  if (!entry?.content) return change;
  const { from: _from, to: _to, ...rest } = change;
  return { ...rest, redacted: true } as T;
}

/** The event `setting.changed`: what moved, never to what (GlobalEvent in events.ts). */
export const SettingChangedWhat = z.enum(['changed', 'undone', 'restored']);
