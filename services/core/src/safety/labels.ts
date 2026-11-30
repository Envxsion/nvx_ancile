/**
 * ------------------------------------------------------------------
 *  Title    |  Sensitivity labels: Normal, Sensitive, Private
 *  Ref      |  SC4 · docs/privacy.md (Sensitivity labels) · SC34.md
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Each notebook has a label. Private is the notebook's
 *           |  private switch (nothing leaves this machine, as before);
 *           |  Sensitive means text from it is checked on its way out
 *           |  (needToKnow.ts); Normal is not checked.
 *  How      |  core.notebook_labels holds the Sensitive switch and its
 *           |  two options; core.notebook_label_changes keeps each
 *           |  change of label (a recorded change). Labels travel with
 *           |  derived text: a thread that takes in a summary or
 *           |  sources from a stricter notebook (a context link, a
 *           |  seeded thread) is marked with that label in
 *           |  core.label_marks, and its label is the stricter of its
 *           |  notebook's and its mark.
 *  Note     |  A label can only be raised by derived text, never
 *           |  lowered: a mark stays with the thread, because the text
 *           |  it took in is still in its conversation.
 *           |  TODO(phase-5): a notebook merge takes the stricter of
 *           |  the two labels (notebooks/merge.ts).
 * ------------------------------------------------------------------
 */

import {
  type NotebookLabel,
  type NotebookLabelChange,
  type NotebookLabelPatch,
  type NotebookLabelSettings,
  type SensitivityLabel,
  stricterLabel,
} from '@nvx/contracts';
import type { Sql } from 'postgres';
import { logFor } from '../obs/logger';

const log = logFor('labels');

export interface LabelRow {
  sensitive: boolean;
  check_own_text: boolean;
  larger_check: boolean;
}

const NONE: LabelRow = { sensitive: false, check_own_text: false, larger_check: false };

export interface LabelStore {
  get(notebookId: string): Promise<LabelRow | null>;
  put(notebookId: string, row: LabelRow): Promise<void>;
  addChange(notebookId: string, from: SensitivityLabel, to: SensitivityLabel): Promise<void>;
  changes(notebookId: string, limit: number): Promise<NotebookLabelChange[]>;
  mark(threadId: string, label: 'sensitive', fromNotebookId: string | null, reason: string): Promise<void>;
  markOf(threadId: string): Promise<'sensitive' | null>;
}

export interface LabelDeps {
  store: LabelStore;
  isPrivate(notebookId: string): Promise<boolean>;
  /** The thread's notebook (null: none; undefined: no such thread). */
  threadNotebook(threadId: string): Promise<string | null | undefined>;
}

export interface ResolvedLabel {
  label: SensitivityLabel;
  settings: NotebookLabelSettings;
  notebookId: string | null;
  /** The label came from derived text the thread took in, not from its notebook. */
  derived: boolean;
}

const settingsOf = (r: LabelRow | null): NotebookLabelSettings => ({
  check_own_text: r?.check_own_text ?? false,
  larger_check: r?.larger_check ?? false,
});

export class Labels {
  constructor(private readonly d: LabelDeps) {}

  private async own(notebookId: string): Promise<{ label: SensitivityLabel; row: LabelRow | null }> {
    const [priv, row] = await Promise.all([this.d.isPrivate(notebookId), this.d.store.get(notebookId)]);
    return { label: priv ? 'private' : row?.sensitive ? 'sensitive' : 'normal', row };
  }

  /** A notebook's label as the scope editor shows it. */
  async notebook(notebookId: string): Promise<NotebookLabel> {
    const [{ label, row }, changes] = await Promise.all([
      this.own(notebookId),
      this.d.store.changes(notebookId, 20),
    ]);
    return { label, settings: settingsOf(row), changes };
  }

  /**
   * The label of what a run is working on: its notebook's, raised by any mark on its thread. A store that cannot
   * be read is Sensitive for a thread in a notebook (fail closed: the check runs), Normal otherwise.
   */
  async of(ref: { notebookId?: string | null; threadId?: string | null }): Promise<ResolvedLabel> {
    try {
      let notebookId = ref.notebookId ?? null;
      if (!notebookId && ref.threadId) notebookId = (await this.d.threadNotebook(ref.threadId)) ?? null;
      const own = notebookId ? await this.own(notebookId) : { label: 'normal' as const, row: null };
      const mark = ref.threadId ? await this.d.store.markOf(ref.threadId) : null;
      const label = mark ? stricterLabel(own.label, mark) : own.label;
      return { label, settings: settingsOf(own.row), notebookId, derived: label !== own.label };
    } catch (err) {
      log.warn({ err: (err as Error).message }, 'labels: could not read; checked as Sensitive');
      return {
        label: 'sensitive',
        settings: settingsOf(null),
        notebookId: ref.notebookId ?? null,
        derived: false,
      };
    }
  }

  /**
   * Apply the label part of a scope change. `wasPrivate` and `isPrivate` are the private switch before and after,
   * so a change to or from Private is recorded too. Returns the new label.
   */
  async apply(
    notebookId: string,
    patch: NotebookLabelPatch | undefined,
    priv: { was: boolean; now: boolean },
  ): Promise<SensitivityLabel> {
    const row = (await this.d.store.get(notebookId)) ?? NONE;
    const next: LabelRow = {
      sensitive: patch?.sensitive ?? row.sensitive,
      check_own_text: patch?.check_own_text ?? row.check_own_text,
      larger_check: patch?.larger_check ?? row.larger_check,
    };
    const labelOf = (p: boolean, r: LabelRow): SensitivityLabel =>
      p ? 'private' : r.sensitive ? 'sensitive' : 'normal';
    const from = labelOf(priv.was, row);
    const to = labelOf(priv.now, next);
    if (patch && Object.keys(patch).length) await this.d.store.put(notebookId, next);
    if (from !== to) {
      await this.d.store.addChange(notebookId, from, to);
      log.info({ notebook_id: notebookId, from, to }, 'a notebook label was changed');
    }
    return to;
  }

  /**
   * Derived text crossed into a thread: it takes the stricter label. Only Sensitive is carried this way; text from
   * a private notebook does not reach another notebook's thread at all (the scopes refuse it).
   */
  async carry(threadId: string, from: SensitivityLabel, fromNotebookId: string | null, reason: string) {
    if (from !== 'sensitive') return;
    const now = await this.of({ threadId });
    if (stricterLabel(now.label, from) === now.label) return;
    await this.d.store.mark(threadId, 'sensitive', fromNotebookId, reason).catch((err: unknown) => {
      log.warn({ thread_id: threadId, err: (err as Error).message }, 'labels: could not mark a thread');
    });
  }
}

/* ---- stores ------------------------------------------------------------------- */

export class MemoryLabelStore implements LabelStore {
  readonly rows = new Map<string, LabelRow>();
  readonly log: (NotebookLabelChange & { notebookId: string })[] = [];
  readonly marks = new Map<string, { label: 'sensitive'; from: string | null; reason: string }>();
  async get(id: string) {
    return this.rows.get(id) ?? null;
  }
  async put(id: string, row: LabelRow) {
    this.rows.set(id, { ...row });
  }
  async addChange(notebookId: string, from: SensitivityLabel, to: SensitivityLabel) {
    this.log.unshift({ notebookId, from, to, at: new Date().toISOString() });
  }
  async changes(notebookId: string, limit: number) {
    return this.log
      .filter((c) => c.notebookId === notebookId)
      .slice(0, limit)
      .map(({ at, from, to }) => ({ at, from, to }));
  }
  async mark(threadId: string, label: 'sensitive', from: string | null, reason: string) {
    this.marks.set(threadId, { label, from, reason });
  }
  async markOf(threadId: string) {
    return this.marks.get(threadId)?.label ?? null;
  }
}

export class PgLabelStore implements LabelStore {
  constructor(private readonly sql: Sql) {}

  async get(notebookId: string): Promise<LabelRow | null> {
    const [r] = await this.sql<LabelRow[]>`
      select sensitive, check_own_text, larger_check from core.notebook_labels where notebook_id = ${notebookId}`;
    return r ?? null;
  }

  async put(notebookId: string, row: LabelRow) {
    await this.sql`
      insert into core.notebook_labels (notebook_id, sensitive, check_own_text, larger_check)
      values (${notebookId}, ${row.sensitive}, ${row.check_own_text}, ${row.larger_check})
      on conflict (notebook_id) do update set sensitive = excluded.sensitive,
        check_own_text = excluded.check_own_text, larger_check = excluded.larger_check, updated_at = now()`;
  }

  async addChange(notebookId: string, from: SensitivityLabel, to: SensitivityLabel) {
    await this.sql`
      insert into core.notebook_label_changes (notebook_id, from_label, to_label) values (${notebookId}, ${from}, ${to})`;
  }

  async changes(notebookId: string, limit: number): Promise<NotebookLabelChange[]> {
    const rows = await this.sql<{ at: Date; from_label: SensitivityLabel; to_label: SensitivityLabel }[]>`
      select at, from_label, to_label from core.notebook_label_changes
      where notebook_id = ${notebookId} order by at desc, id desc limit ${limit}`;
    return rows.map((r) => ({ at: r.at.toISOString(), from: r.from_label, to: r.to_label }));
  }

  async mark(threadId: string, label: 'sensitive', fromNotebookId: string | null, reason: string) {
    await this.sql`
      insert into core.label_marks (thread_id, label, from_notebook_id, reason)
      values (${threadId}, ${label}, ${fromNotebookId}, ${reason.slice(0, 200)})
      on conflict (thread_id) do nothing`;
  }

  async markOf(threadId: string): Promise<'sensitive' | null> {
    const [r] = await this.sql<{ label: 'sensitive' }[]>`
      select label from core.label_marks where thread_id = ${threadId}`;
    return r?.label ?? null;
  }
}
