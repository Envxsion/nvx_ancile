/**
 * ------------------------------------------------------------------
 *  Title    |  Settings service
 *  Ref      |  ST1 §5.2, §5.3, §8 and §9 (spec ST1)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  One document of settings per scope, every change to it
 *           |  recorded with its author and undoable, and the whole
 *           |  document restorable to how it was at a time.
 *  How      |  A document is flat: leaf path to value (the paths the
 *           |  registry names). It lives in core.settings under
 *           |  prefs.doc.<scope> and every write is also committed to
 *           |  the settings history (history.ts). The everywhere
 *           |  document is mirrored into ui_state "prefs" so readers
 *           |  that predate this (the desktop shell, the end-to-end
 *           |  set-up) still see the choices. Device values belong to
 *           |  the browser; Core only keeps a mirror of them for the
 *           |  timeline and never sends them to another device.
 *           |  A window sends the changes it made and Core applies
 *           |  each onto the current document, so two devices that
 *           |  changed different settings both stand. An agent or an
 *           |  extension sends `set`. A temporary change (battery
 *           |  saver) is recorded and published but never replaces the
 *           |  stored value: the person's own choice stays beneath it.
 *           |  A held row (ST1b) keeps its value in Core's own stores,
 *           |  not in a document: its changes are recorded here by
 *           |  recordHeld (from the routes that write it, heldRoutes.ts)
 *           |  and put back by undo through the module's own method
 *           |  (held.ts), so every check the module makes runs again.
 *  Note     |  Privacy and safety rows are the paired browser's alone:
 *           |  canChange (contracts) refuses an agent, an extension, an
 *           |  automatic rule or another device, and any request that
 *           |  did not present the browser's session cookie, before
 *           |  anything is written. Undoing a held row also needs the
 *           |  browser whenever every route that writes it does.
 *           |  Events carry no value.
 *           |  A document that fails to load is replaced at once by
 *           |  the last good copy in the history (ST1 5.4): the
 *           |  damaged text is kept beside a notice, so "Show the
 *           |  difference" can say what was wrong, and nothing falls
 *           |  back to defaults unless no copy was ever written.
 *           |  A change a window queued while Core was away
 *           |  (`queued`) is checked against what changed since: if
 *           |  a newer value was set elsewhere it is not applied, and
 *           |  comes back as a conflict for the person to settle.
 * ------------------------------------------------------------------
 */

import {
  AncileError,
  type ChangeAuthor,
  type ChangeInput,
  type ChangesPage,
  canChange,
  DEFAULT_PREFERENCES,
  entryById,
  entryForPref,
  formatJobChoice,
  type GlobalEvent,
  migrateValue,
  Preferences,
  type PutSettings,
  type PutSettingsResult,
  parseJobChoice,
  prefLeaves,
  REGISTRY,
  type RecoveryDiff,
  type RecoveryNotice,
  redactChange,
  SETTING_GROUPS,
  type SettingChange,
  type SettingConflict,
  type SettingEntry,
  type SettingsDocument,
  type SettingsRestoreResult,
  type UndoResult,
  withPrefLeaf,
} from '@nvx/contracts';
import { monotonicFactory } from 'ulid';
import { sessionRequired } from '../http/guard';
import type { OwnerAction } from '../http/owner';
import { log } from '../obs/logger';
import type { SettingsStore } from '../settings';
import type { StateStore } from '../state/routes';
import type { HeldSettings } from './held';
import type { SettingsHistory, StoredChange } from './history';

export interface PrefsContext {
  /** The request presented the paired browser's session cookie, not only the install key. */
  cookie: boolean;
  /** The window's own name, for the device document. */
  device?: string | undefined;
  /** The capability the request guard made for the paired browser (SC3a); absent for a key. */
  owner?: OwnerAction | undefined;
}

type ChangedEvent = Extract<GlobalEvent, { type: 'setting.changed' }>;
type Publish = (e: Omit<ChangedEvent, 'seq' | 'at'>) => unknown;

export interface SettingsServiceDeps {
  settings: SettingsStore;
  /** Only for ui_state "prefs": the one-time seed, and the copy older readers still look at. */
  state: StateStore;
  history: SettingsHistory;
  publish: Publish;
  /** The rows whose value lives in Core's own stores (ST1b): how to read one and put one back. */
  held?: HeldSettings;
  now?: () => string;
  newId?: () => string;
  clock?: () => number;
}

const err = (code: string, title: string, hint: string, status: number, detail?: string) =>
  new AncileError({
    code,
    title,
    hint,
    status,
    errorClass: status >= 500 ? 'bug' : 'permanent',
    ...(detail ? { detail: detail.slice(0, 200) } : {}),
  });

const badScope = (s: string) =>
  err(
    'settings.bad_scope',
    'That is not a place settings live',
    'Use everywhere, device, notebook:<id> or thread:<id>.',
    400,
    s,
  );
const unknownSetting = (p: string) =>
  err(
    'settings.unknown_setting',
    'There is no setting with that name',
    'Check the name against the list at GET /settings/registry.',
    400,
    p,
  );
const wrongScope = (p: string, scope: string) =>
  err(
    'settings.wrong_scope',
    'That setting does not live there',
    scope === 'device' || p
      ? 'Device settings stay on the device that owns them; everything else lives under everywhere.'
      : 'Check which places a setting allows.',
    400,
    `${p} in ${scope}`,
  );
const invalidValue = (p: string) =>
  err(
    'settings.invalid_value',
    'That value is not one this setting accepts',
    'Pick one of its choices, or a number inside its range.',
    400,
    p,
  );
const notYours = (id: string) =>
  err(
    'settings.not_yours',
    'Only you, in the NVX Ancile app, can change that setting',
    'It affects privacy or safety, so an agent, an extension, a script or an automatic rule cannot change it. Change it in Settings.',
    403,
    id,
  );
const unreadable = (key: string) =>
  err(
    'settings.unreadable',
    'Settings could not be read',
    'The saved copy is damaged. Restore an earlier copy from Settings, or copy the debug info and report it.',
    500,
    key,
  );

/** Keys in order, so a value read back from jsonb (which sorts them) is the value that was written. */
const canonical = (v: unknown): unknown =>
  Array.isArray(v)
    ? v.map(canonical)
    : v !== null && typeof v === 'object'
      ? Object.fromEntries(
          Object.entries(v as Record<string, unknown>)
            .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
            .map(([k, x]) => [k, canonical(x)]),
        )
      : v;
export const same = (a: unknown, b: unknown) => JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));

/** TX1b: a null for a row in a thread's or notebook's document means "no value of its own here". */
const clears = (scope: string, p: { to: unknown }) =>
  p.to === null && (scope.startsWith('thread:') || scope.startsWith('notebook:'));

/** A document's value for a row: what is stored, even null, else the row's default. */
const valueIn = (values: Record<string, unknown>, leaf: { path: string; entry: SettingEntry }): unknown =>
  Object.hasOwn(values, leaf.path) ? values[leaf.path] : leaf.entry.default;

/** A registry row's place in a document: a preference path, or the path of a device value kept outside the preferences. */
export interface Leaf {
  entry: SettingEntry;
  path: string;
}

export function leafOf(path: string): Leaf | undefined {
  // A preference path, or the path of a device value the window keeps itself (`ui.railOpen`).
  const entry = entryForPref(path);
  return entry ? { entry, path } : undefined;
}

/** Whether a value is one this row accepts. */
export function validValue(leaf: Leaf, value: unknown): boolean {
  const { entry } = leaf;
  if (entry.pref) {
    const parsed = Preferences.safeParse(withPrefLeaf(DEFAULT_PREFERENCES, entry.pref, value));
    // A schema that quietly swaps a bad value for its default (catch) has refused it.
    return parsed.success && same(prefLeaves(parsed.data)[entry.pref], value);
  }
  const c = entry.control;
  if (c.kind === 'toggle') return typeof value === 'boolean';
  if (c.kind === 'choice') return c.options.some((o) => same(o.value, value));
  if (c.kind === 'range') return typeof value === 'number' && value >= c.min && value <= c.max;
  // The default model: any id up to 200 characters; empty means "chosen for you".
  if (c.kind === 'custom' && c.id === 'modelId') return typeof value === 'string' && value.length <= 200;
  // SK1: a background job's model is one well-formed choice string (jobs.ts); the job itself checks it takes it.
  if (c.kind === 'custom' && c.id === 'jobModel')
    return typeof value === 'string' && formatJobChoice(parseJobChoice(value)) === value;
  return false;
}

/** A change to a content row that stays on its device sends no value (custom CSS): only that it changed. */
const withheld = (p: { leaf: Leaf; to: unknown }): boolean =>
  p.leaf.entry.content && p.leaf.entry.scope === 'device' && p.to === undefined;

/** Where a row's value lives: device rows in the device document, the rest in the scopes they allow. */
function fits(scope: string, entry: SettingEntry): boolean {
  const base = scope.split(':')[0];
  if (base === 'device') return entry.scope === 'device';
  if (base === 'everywhere') return entry.scope !== 'device';
  return (entry.allows as readonly string[]).includes(base as string);
}

const parseScope = (s: string): string => {
  if (!/^(everywhere|device|(notebook|thread):[A-Za-z0-9_-]{1,64})$/.test(s)) throw badScope(s);
  return s;
};

/** The defaults of every row that lives in a scope. */
function defaultsFor(scope: string): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const base = scope.split(':')[0];
  if (base !== 'everywhere' && base !== 'device') return out;
  for (const e of REGISTRY) {
    if (e.pref && fits(scope, e)) out[e.pref] = e.default;
    else if (e.local && base === 'device' && e.default !== undefined) out[e.local] = e.default;
  }
  return out;
}

const iso = (s: string) => {
  const t = Date.parse(s);
  return Number.isNaN(t) ? null : new Date(t).toISOString();
};

interface Planned {
  leaf: Leaf;
  to: unknown;
  author: ChangeAuthor;
  via: string;
  temporary: boolean;
  clientId: string | null;
  at: string | null;
  queued: boolean;
  from: unknown;
}

/** The damaged text of a document, kept beside the notice that it was replaced. */
interface Damaged {
  notice: RecoveryNotice;
  raw: unknown;
}
const RECOVERY_KEY = 'prefs.recovery';

/** Why a stored document is not one to use, in words that name no value. Null: it is fine. */
function whyDamaged(scope: string, raw: unknown): string | null {
  const r = raw as { rev?: unknown; at?: unknown; values?: unknown } | null;
  if (
    !r ||
    typeof r !== 'object' ||
    typeof r.rev !== 'number' ||
    typeof r.at !== 'string' ||
    !r.values ||
    typeof r.values !== 'object' ||
    Array.isArray(r.values)
  )
    return 'the saved copy is not a settings document';
  for (const [path, v] of Object.entries(r.values as Record<string, unknown>)) {
    const leaf = leafOf(path);
    if (!leaf || !fits(scope, leaf.entry)) return `${path} is not a setting that lives here`;
    if (!validValue(leaf, migrateValue(path, v))) return `${path} holds a value that setting does not accept`;
  }
  return null;
}

const shown = (v: unknown): unknown =>
  typeof v === 'string' && v.length > 200 ? `${v.slice(0, 200)}...` : v;

export class SettingsService {
  private readonly now: () => string;
  private readonly newId: () => string;
  private readonly clock: () => number;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(private readonly deps: SettingsServiceDeps) {
    this.now = deps.now ?? (() => new Date().toISOString());
    const ulid = monotonicFactory();
    this.newId = deps.newId ?? (() => `chg_${ulid()}`);
    this.clock = deps.clock ?? Date.now;
  }

  /** Writes happen one at a time, so two of them never build on the same old document. */
  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.queue.then(fn, fn);
    this.queue = next.catch(() => undefined);
    return next;
  }

  registry() {
    return { version: 1 as const, groups: SETTING_GROUPS, entries: REGISTRY };
  }

  /* ---- documents ---- */

  private key(scope: string, device: string | undefined): string {
    return scope === 'device' ? `prefs.doc.device.${device ?? 'default'}` : `prefs.doc.${scope}`;
  }

  private async seed(): Promise<Record<string, unknown>> {
    const ui = (await this.deps.state.getUi('prefs').catch(() => undefined)) as
      | { prefs?: unknown }
      | undefined;
    const parsed = Preferences.safeParse(ui?.prefs ?? {});
    const leaves = prefLeaves(parsed.success ? parsed.data : DEFAULT_PREFERENCES);
    const values: Record<string, unknown> = {};
    for (const [path, v] of Object.entries(leaves)) {
      const e = entryForPref(path);
      if (e && e.scope !== 'device') values[path] = v;
    }
    return values;
  }

  private async load(scope: string, device?: string): Promise<SettingsDocument> {
    const key = this.key(scope, device);
    const raw = await this.deps.settings.get<{ rev?: unknown; at?: unknown; values?: unknown }>(key);
    if (raw === undefined) {
      const doc: SettingsDocument = {
        scope,
        rev: 0,
        at: this.now(),
        values: { ...defaultsFor(scope), ...(scope === 'everywhere' ? await this.seed() : {}) },
      };
      // Kept at once, so a seed from the older copy happens one time only.
      if (scope === 'everywhere')
        await this.deps.settings.set(key, { rev: 0, at: doc.at, values: doc.values });
      return doc;
    }
    const why = whyDamaged(scope, raw);
    if (why) return this.recover(scope, device, raw, why);
    // Old words are read as the new ones (migrateValue); the copy on disk is rewritten with its next change.
    const values = Object.fromEntries(
      Object.entries((raw as { values: Record<string, unknown> }).values).map(([k, v]) => [
        k,
        migrateValue(k, v),
      ]),
    );
    // A setting added since this was saved reads as its default.
    const ok = raw as { rev: number; at: string };
    return { scope, rev: ok.rev, at: ok.at, values: { ...defaultsFor(scope), ...values } };
  }

  /* ---- the last good copy (ST1 5.4) ---- */

  private async damaged(): Promise<Damaged[]> {
    const have = await this.deps.settings.get<{ items?: Damaged[] }>(RECOVERY_KEY).catch(() => undefined);
    return Array.isArray(have?.items) ? have.items : [];
  }

  /** Use the last copy that was written and says so; keep the damaged text for the difference. */
  private async recover(
    scope: string,
    device: string | undefined,
    raw: unknown,
    reason: string,
  ): Promise<SettingsDocument> {
    const found_at = this.now();
    const good = scope === 'device' ? null : await this.deps.history.docAt(scope, found_at).catch(() => null);
    const usable = good && !whyDamaged(scope, good) ? good : null;
    const oldRev = (raw as { rev?: unknown } | null)?.rev;
    const doc: SettingsDocument = {
      scope,
      // Never behind what a stale writer may hold.
      rev: Math.max(typeof oldRev === 'number' ? oldRev : 0, usable?.rev ?? 0) + 1,
      at: found_at,
      values: { ...defaultsFor(scope), ...(usable?.values ?? {}) },
    };
    // If even the copy cannot be put back, the person is told plainly, as before.
    await this.store(doc, device).catch(() => {
      throw unreadable(this.key(scope, device));
    });
    const notice: RecoveryNotice = {
      scope: scope as RecoveryNotice['scope'],
      copy_at: usable?.at ?? null,
      found_at,
      reason,
    };
    const items = (await this.damaged()).filter((d) => d.notice.scope !== scope);
    await this.deps.settings.set(RECOVERY_KEY, { items: [...items, { notice, raw }] });
    log.warn(
      { scope, reason, copy_at: notice.copy_at },
      'settings: a document was damaged, the last good copy is in use',
    );
    return doc;
  }

  async recoveryStatus(): Promise<{ notices: RecoveryNotice[] }> {
    return { notices: (await this.damaged()).map((d) => d.notice) };
  }

  /** What differs between the damaged text and the copy in use. Content rows say so and show no value. */
  async recoveryDiff(scope: string): Promise<RecoveryDiff> {
    const item = (await this.damaged()).find((d) => d.notice.scope === scope);
    if (!item)
      throw err(
        'settings.no_recovery',
        'Nothing was recovered for that place',
        'There is no difference to show: the settings there loaded as saved.',
        404,
        scope,
      );
    const now = (await this.load(scope)).values;
    const before = ((item.raw as { values?: unknown } | null)?.values ?? null) as Record<
      string,
      unknown
    > | null;
    const rows: RecoveryDiff['rows'] = [];
    if (!before || typeof before !== 'object' || Array.isArray(before))
      rows.push({ path: '(the whole file)', setting: null, note: 'It could not be read as settings.' });
    else
      for (const path of [...new Set([...Object.keys(before), ...Object.keys(now)])].sort()) {
        const leaf = leafOf(path);
        const had = Object.hasOwn(before, path) ? before[path] : undefined;
        const kept = Object.hasOwn(now, path) ? now[path] : undefined;
        if (same(had, kept)) continue;
        // A value the damaged file did not mention and that is the default is not a difference.
        if (had === undefined && leaf && same(kept, leaf.entry.default)) continue;
        if (leaf?.entry.content)
          rows.push({ path, setting: leaf.entry.id, note: 'Kept on its computer, not shown here.' });
        else
          rows.push({
            path,
            setting: leaf?.entry.id ?? null,
            ...(had === undefined ? {} : { damaged: shown(had) }),
            ...(kept === undefined ? {} : { kept: shown(kept) }),
            ...(leaf ? {} : { note: 'Not a setting NVX Ancile knows.' }),
          });
      }
    return { scope: scope as RecoveryDiff['scope'], copy_at: item.notice.copy_at, rows };
  }

  /** The person has seen it: the notice goes, and the damaged text with it. */
  async dismissRecovery(scope: string): Promise<void> {
    const items = (await this.damaged()).filter((d) => d.notice.scope !== scope);
    await this.deps.settings.set(RECOVERY_KEY, { items });
  }

  private async store(doc: SettingsDocument, device: string | undefined): Promise<void> {
    await this.deps.settings.set(this.key(doc.scope, device), {
      rev: doc.rev,
      at: doc.at,
      values: doc.values,
    });
  }

  /** Older readers (the desktop shell, the end-to-end set-up) read ui_state "prefs". */
  private async mirror(doc: SettingsDocument): Promise<void> {
    if (doc.scope !== 'everywhere') return;
    try {
      let prefs: Preferences = DEFAULT_PREFERENCES;
      for (const [path, v] of Object.entries(doc.values)) {
        const e = entryForPref(path);
        if (e && e.scope !== 'device') prefs = withPrefLeaf(prefs, path, v);
      }
      await this.deps.state.putUi('prefs', { prefs: Preferences.parse(prefs), changedAt: this.clock() });
    } catch (e) {
      log.warn({ err: e }, 'settings: could not mirror the document into ui_state prefs');
    }
  }

  async get(scope: string, ctx: Pick<PrefsContext, 'device'> = {}): Promise<SettingsDocument> {
    const doc = await this.load(parseScope(scope), ctx.device);
    const item = (await this.damaged()).find((d) => d.notice.scope === doc.scope);
    if (!item) return doc;
    const { copy_at, found_at, reason } = item.notice;
    return { ...doc, recovered: { copy_at, found_at, reason } };
  }

  /* ---- writing ---- */

  private redact(c: StoredChange): SettingChange {
    return redactChange(entryById(c.setting), c);
  }

  private async tell(changes: StoredChange[], what: 'changed' | 'undone' | 'restored'): Promise<void> {
    for (const c of changes) {
      try {
        await this.deps.publish({
          type: 'setting.changed',
          setting: c.setting,
          scope: c.scope,
          change_id: c.id,
          author: c.author.kind,
          what,
        });
      } catch (e) {
        log.warn({ err: e }, 'settings: could not publish setting.changed');
      }
    }
  }

  private summary(changes: StoredChange[]): string {
    if (changes.length !== 1) return `${changes.length} settings`;
    const c = changes[0] as StoredChange;
    const e = entryById(c.setting);
    if (e?.content) return `${c.setting} changed`;
    const text = (v: unknown) => JSON.stringify(v ?? null).slice(0, 40);
    return `${c.setting} ${text(c.from)} to ${text(c.to)}`;
  }

  /** Turn what a window or an agent asked for into changes, checking everything before anything is written. */
  private async apply(
    scope: string,
    doc: SettingsDocument,
    planned: Planned[],
    ctx: PrefsContext,
  ): Promise<{
    values: Record<string, unknown>;
    fresh: StoredChange[];
    echoed: StoredChange[];
    docChanged: boolean;
    conflicts: SettingConflict[];
  }> {
    const echoed: StoredChange[] = [];
    const conflicts: SettingConflict[] = [];
    const todo: Planned[] = [];
    for (const p of planned) {
      if (p.clientId) {
        const was = await this.deps.history.seen(p.clientId);
        if (was) {
          echoed.push(was);
          continue;
        }
      }
      if (!fits(scope, p.leaf.entry)) throw wrongScope(p.leaf.path, scope);
      if (!withheld(p) && !clears(scope, p) && !validValue(p.leaf, p.to)) throw invalidValue(p.leaf.path);
      if (!canChange(p.leaf.entry, p.author, ctx.cookie)) throw notYours(p.leaf.entry.id);
      if (p.queued && !p.temporary && !withheld(p)) {
        // Made while Core was away: if something else set this since, show both instead of writing over it.
        const now = valueIn(doc.values, p.leaf);
        if (p.from !== undefined && !same(now, p.from) && !same(now, p.to)) {
          const { changes } = await this.deps.history.list({ limit: 1, setting: p.leaf.entry.id });
          const last = changes[0];
          if (last && !last.undone_by && Date.parse(last.at) > Date.parse(p.at ?? this.now())) {
            conflicts.push({
              client_id: p.clientId ?? '',
              setting: p.leaf.entry.id,
              path: p.leaf.path,
              mine: p.to,
              theirs: now,
              theirs_at: last.at,
              theirs_author: last.author.name ?? last.author.kind,
            });
            continue;
          }
        }
      }
      todo.push(p);
    }
    const values = { ...doc.values };
    const fresh: StoredChange[] = [];
    let docChanged = false;
    for (const p of todo) {
      if (withheld(p)) {
        // A value that never leaves the browser: only that it changed is kept.
        fresh.push({
          id: this.newId(),
          at: (p.at && iso(p.at)) || this.now(),
          setting: p.leaf.entry.id,
          path: p.leaf.path,
          scope: scope as SettingChange['scope'],
          author: p.author,
          via: p.via,
          from: undefined,
          to: undefined,
          redacted: true,
          undoes: null,
          undone_by: null,
          temporary: false,
          client_id: p.clientId,
        });
        continue;
      }
      const current = valueIn(values, p.leaf);
      // TX1b: null in a thread's or notebook's document takes its own value away, so the wider one applies.
      if (clears(scope, p)) {
        if (!Object.hasOwn(values, p.leaf.path)) continue;
        delete values[p.leaf.path];
        docChanged = true;
      } else {
        if (same(current, p.to)) continue;
        if (!p.temporary) {
          values[p.leaf.path] = p.to;
          docChanged = true;
        }
      }
      const at = (p.at && iso(p.at)) || this.now();
      fresh.push({
        id: this.newId(),
        at: Date.parse(at) > Date.parse(this.now()) + 60_000 ? this.now() : at,
        setting: p.leaf.entry.id,
        path: p.leaf.path,
        scope: scope as SettingChange['scope'],
        author: p.author,
        via: p.via,
        from: current,
        to: p.to,
        redacted: false,
        undoes: null,
        undone_by: null,
        temporary: p.temporary,
        client_id: p.clientId,
      });
    }
    return { values, fresh, echoed, docChanged, conflicts };
  }

  private async commit(
    scope: string,
    doc: SettingsDocument,
    device: string | undefined,
    values: Record<string, unknown>,
    fresh: StoredChange[],
    docChanged: boolean,
    what: 'changed' | 'undone' | 'restored',
  ): Promise<SettingsDocument> {
    const next: SettingsDocument = docChanged ? { scope, rev: doc.rev + 1, at: this.now(), values } : doc;
    // The history first: if the repository refuses, nothing else has moved.
    await this.deps.history.append(scope, docChanged ? next : null, fresh, this.summary(fresh));
    if (docChanged) {
      await this.store(next, device);
      await this.mirror(next);
    }
    await this.tell(fresh, what);
    return next;
  }

  put(scopeIn: string, input: PutSettings, ctx: PrefsContext): Promise<PutSettingsResult> {
    const scope = parseScope(scopeIn);
    return this.serial(async () => {
      const device = 'device' in input && input.device ? input.device : ctx.device;
      const doc = await this.load(scope, device);
      const planned: Planned[] = [];
      const need = (path: string): Leaf => {
        const leaf = leafOf(path);
        if (!leaf) throw unknownSetting(path);
        return leaf;
      };
      if ('set' in input) {
        if (scope === 'device') throw wrongScope(Object.keys(input.set).join(', '), scope);
        for (const [path, to] of Object.entries(input.set))
          planned.push({
            leaf: need(path),
            to: migrateValue(path, to),
            author: input.author,
            via: input.via,
            temporary: input.temporary,
            clientId: null,
            at: null,
            queued: false,
            from: undefined,
          });
      } else if (input.changes.length) {
        for (const c of input.changes as ChangeInput[])
          planned.push({
            leaf: need(c.path),
            to: migrateValue(c.path, c.to),
            author: c.author,
            via: c.via,
            temporary: c.temporary,
            clientId: c.client_id,
            at: c.at ?? null,
            queued: c.queued === true,
            from: c.from,
          });
      } else {
        // A whole document with no list of changes: what differs is a change by you, from another copy.
        for (const [path, to] of Object.entries(input.values)) {
          const leaf = need(path);
          if (!same(valueIn(doc.values, leaf), to))
            planned.push({
              leaf,
              to,
              author: { kind: 'you' },
              via: 'sync',
              temporary: false,
              clientId: null,
              at: null,
              queued: false,
              from: undefined,
            });
        }
      }
      const { values, fresh, echoed, docChanged, conflicts } = await this.apply(scope, doc, planned, ctx);
      const asked = conflicts.length ? { conflicts } : {};
      if (fresh.length === 0) return { doc, changes: echoed.map((c) => this.redact(c)), ...asked };
      const next = await this.commit(scope, doc, device, values, fresh, docChanged, 'changed');
      return { doc: next, changes: [...echoed, ...fresh].map((c) => this.redact(c)), ...asked };
    });
  }

  /* ---- reading the changes ---- */

  async changes(q: {
    limit?: number | undefined;
    before?: string | undefined;
    author?: string | undefined;
    setting?: string | undefined;
  }): Promise<ChangesPage> {
    const limit = Math.min(200, Math.max(1, Math.floor(q.limit ?? 50) || 50));
    const page = await this.deps.history.list({
      limit,
      before: q.before,
      author: q.author,
      setting: q.setting,
    });
    return { changes: page.changes.map((c) => this.redact(c)), next: page.next };
  }

  /* ---- undo ---- */

  undo(id: string, ctx: PrefsContext): Promise<UndoResult> {
    return this.serial(async () => {
      const c = await this.deps.history.get(id);
      if (!c)
        throw err(
          'settings.change_not_found',
          'That change is not in the history',
          'Open the changes list again; it may be older than the history Ancile keeps.',
          404,
          id,
        );
      if (c.undone_by)
        throw err(
          'settings.already_undone',
          'That change was already undone',
          'Open the changes list: the undo is there, and it can be undone in turn.',
          409,
          id,
        );
      const heldEntry = entryById(c.setting);
      if (heldEntry?.held) return this.undoHeld(c, heldEntry, ctx);
      const leaf = leafOf(c.path ?? c.setting);
      if (!leaf) throw unknownSetting(c.path ?? c.setting);
      if (!canChange(leaf.entry, { kind: 'you' }, ctx.cookie)) throw notYours(leaf.entry.id);
      if (c.redacted && c.from === undefined && c.to === undefined)
        throw err(
          'settings.value_withheld',
          'That change cannot be undone from here',
          'Its value stays in the browser that made it, so undo it there, from the changes list.',
          409,
          id,
        );
      const device = ctx.device;
      const doc = await this.load(c.scope, device);
      const current = valueIn(doc.values, leaf);
      const target = c.from === undefined ? leaf.entry.default : c.from;
      const values = { ...doc.values };
      // A temporary layer never replaced your value, so there is nothing to put back.
      const docChanged = !c.temporary && !same(current, target);
      if (docChanged) values[leaf.path] = target;
      const undo: StoredChange = {
        id: this.newId(),
        at: this.now(),
        setting: c.setting,
        path: c.path,
        scope: c.scope,
        author: { kind: 'you' },
        via: 'undo',
        from: current,
        to: target,
        redacted: false,
        undoes: c.id,
        undone_by: null,
        temporary: false,
        client_id: null,
      };
      const next = await this.commit(c.scope, doc, device, values, [undo], docChanged, 'undone');
      const onDevice = c.scope === 'device';
      return {
        change: this.redact(undo),
        doc: onDevice ? null : next,
        // Core cannot write a browser's own storage: the window puts the value back and does not record it again.
        apply: onDevice ? { path: leaf.path, value: target } : null,
      };
    });
  }

  /* ---- held rows: values Core keeps in its own stores ---- */

  /**
   * Record what changed in held rows, made by whoever called the route that writes them. Nothing is written
   * to a document (the value is in the module's own store); a move whose value is the same is not recorded.
   * Returns the changes recorded, without a value for a content row.
   */
  recordHeld(
    moves: { setting: string; from: unknown; to: unknown }[],
    who: { author: ChangeAuthor; via: string },
  ): Promise<SettingChange[]> {
    return this.serial(async () => {
      const fresh: StoredChange[] = [];
      for (const m of moves) {
        const entry = entryById(m.setting);
        if (!entry?.held || same(m.from, m.to)) continue;
        fresh.push({
          id: this.newId(),
          at: this.now(),
          setting: entry.id,
          path: null,
          scope: 'everywhere',
          author: who.author,
          via: who.via,
          from: m.from ?? null,
          to: m.to ?? null,
          redacted: false,
          undoes: null,
          undone_by: null,
          temporary: false,
          client_id: null,
        });
      }
      if (fresh.length === 0) return [];
      await this.deps.history.append('everywhere', null, fresh, this.summary(fresh));
      await this.tell(fresh, 'changed');
      return fresh.map((c) => this.redact(c));
    });
  }

  /**
   * Put a held row's old value back through the module's own method, so every check that method makes runs
   * again. Runs inside undo()'s queue. If the module refuses, nothing is recorded.
   */
  private async undoHeld(c: StoredChange, entry: SettingEntry, ctx: PrefsContext): Promise<UndoResult> {
    const held = this.deps.held;
    if (!held?.has(entry.id))
      throw err(
        'settings.held_unavailable',
        'That setting cannot be changed from here',
        'Open the setting in Settings and change it there.',
        409,
        entry.id,
      );
    if (!canChange(entry, { kind: 'you' }, ctx.cookie)) throw notYours(entry.id);
    // The route that changes the row may ask more than its risk class does (all of /models is the browser's).
    if (!ctx.cookie && held.needsBrowser(entry.id))
      throw sessionRequired(
        'Putting that setting back needs the browser session; the route that changes it does too.',
      );
    if (c.from === undefined)
      throw err(
        'settings.value_withheld',
        'That change cannot be undone from here',
        'Its value stays in the browser that made it, so undo it there, from the changes list.',
        409,
        c.id,
      );
    const target = c.from;
    if (!held.accepts(entry.id, target)) throw invalidValue(entry.id);
    const current = (await held.read(entry.id)) ?? null;
    // Already as it was: nothing to write, and the undo is still recorded.
    if (!same(current, target)) await held.write(entry.id, target, { kind: 'you' }, ctx.owner);
    const undo: StoredChange = {
      id: this.newId(),
      at: this.now(),
      setting: entry.id,
      path: null,
      scope: c.scope,
      author: { kind: 'you' },
      via: 'undo',
      from: current,
      to: target,
      redacted: false,
      undoes: c.id,
      undone_by: null,
      temporary: false,
      client_id: null,
    };
    await this.deps.history.append(c.scope, null, [undo], this.summary([undo]));
    await this.tell([undo], 'undone');
    return { change: this.redact(undo), doc: null, apply: null };
  }

  /* ---- restore ---- */

  restore(at: string, ctx: PrefsContext): Promise<SettingsRestoreResult> {
    return this.serial(async () => {
      const when = iso(at);
      if (!when) throw invalidValue('at');
      const snap = await this.deps.history.docAt('everywhere', when);
      if (!snap)
        throw err(
          'settings.nothing_that_old',
          'There is no saved copy from that time',
          'Pick a later time. The changes list shows what Ancile has kept.',
          404,
          when,
        );
      const doc = await this.load('everywhere');
      const values = { ...doc.values };
      const fresh: StoredChange[] = [];
      const paths = new Set([...Object.keys(snap.values), ...Object.keys(doc.values)]);
      for (const path of [...paths].sort()) {
        const leaf = leafOf(path);
        if (!leaf || !fits('everywhere', leaf.entry)) continue;
        const was = valueIn(snap.values, leaf);
        const cur = valueIn(doc.values, leaf);
        if (same(was, cur) || !validValue(leaf, was)) continue;
        if (!canChange(leaf.entry, { kind: 'you' }, ctx.cookie)) throw notYours(leaf.entry.id);
        values[path] = was;
        fresh.push({
          id: this.newId(),
          at: this.now(),
          setting: leaf.entry.id,
          path,
          scope: 'everywhere',
          author: { kind: 'you' },
          via: 'restore',
          from: cur,
          to: was,
          redacted: false,
          undoes: null,
          undone_by: null,
          temporary: false,
          client_id: null,
        });
      }
      if (fresh.length === 0) return { doc, changes: [] };
      const next = await this.commit('everywhere', doc, ctx.device, values, fresh, true, 'restored');
      return { doc: next, changes: fresh.map((c) => this.redact(c)) };
    });
  }
}
