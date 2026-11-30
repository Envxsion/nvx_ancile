/**
 * ------------------------------------------------------------------
 *  Title    |  Undo's checkpoints in the one history (HI1)
 *  Ref      |  spec LB5 (item 4: "it appears in
 *           |  the history view for that folder") · HI1 section 6
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  A folder's checkpoints are one more kind of history
 *           |  (`checkpoint`), so Undo reads as part of the same view as
 *           |  memory, sources and settings: who made each (an agent
 *           |  with its run and model, or you), when, and what changed.
 *  How      |  The adapter answers the shared questions over the shadow
 *           |  store: `list` is the folder's checkpoints newest first
 *           |  (the object id is the store's id), `diff` is the files
 *           |  that differ between a checkpoint and the folder's latest,
 *           |  `restore` goes back to a checkpoint as a new point in
 *           |  history (a "Before undo" checkpoint first, so the history
 *           |  view's own Undo is a restore of it), and `size` is the
 *           |  disk the stores use. A checkpoint is never deleted by hand
 *           |  (old ones go by the 30-day tidy-up).
 *  Note     |  A file changed since the latest checkpoint is kept by a
 *           |  restore, as in every undo; the answer says how many.
 * ------------------------------------------------------------------
 */

import type { HistoryAuthor, HistoryDiff } from '@nvx/contracts';
import { createTwoFilesPatch } from 'diff';
import type { HistoryAdapter, RawVersion } from '../history/types';
import type { UndoService } from './service';

const PATCH_FILES = 30;
const PATCH_BYTES = 200_000;

const authorOf = (
  kind: string,
  engine: string | null,
  run: string | null,
  model: string | null,
): HistoryAuthor =>
  kind === 'step' || kind === 'baseline'
    ? {
        kind: 'agent',
        name: engine ?? 'agent',
        ...(run && { run }),
        ...(model && { model }),
      }
    : kind === 'manual' || kind === 'undo' || kind === 'redo' || kind === 'before-undo'
      ? { kind: 'you' }
      : { kind: 'unknown' };

export class CheckpointHistory implements HistoryAdapter {
  readonly kind = 'checkpoint' as const;
  constructor(private readonly svc: UndoService) {}

  async list(folderId: string) {
    if (!(await this.svc.enabled())) return { items: [], unavailable: true };
    const rows = await this.svc.history(folderId, 200);
    const items: RawVersion[] = rows.map((c, i) => ({
      version_id: c.commit,
      at: new Date(c.at).toISOString(),
      author: authorOf(c.kind, c.engine, c.run, c.model),
      summary: c.subject,
      size_bytes: null,
      current: i === 0,
      restorable: i !== 0,
      restorable_reason: i === 0 ? 'This is how the folder is now.' : null,
      deletable: false,
    }));
    return { items };
  }

  async diff(folderId: string, versionId: string): Promise<HistoryDiff> {
    const cmp = await this.svc.compareCheckpoint(folderId, versionId).catch(() => null);
    if (!cmp) return { form: 'none', note: null, missing: true };
    if (!cmp.changes.length)
      return { form: 'none', note: 'The folder is the same as this checkpoint.', missing: false };
    let patch = '';
    let shown = 0;
    for (const c of cmp.changes.sort((a, b) => (a.path < b.path ? -1 : 1))) {
      if (shown >= PATCH_FILES || patch.length > PATCH_BYTES) break;
      shown++;
      // This checkpoint is the "before", the folder's latest the "after".
      const a = c.from ? await cmp.store.blobText(c.from.sha) : '';
      const b = c.to ? await cmp.store.blobText(c.to.sha) : '';
      patch +=
        a === null || b === null
          ? `--- a/${c.path}\n+++ b/${c.path}\n(binary or large file)\n`
          : createTwoFilesPatch(`a/${c.path}`, `b/${c.path}`, a, b, '', '', { context: 3 });
    }
    const more = cmp.changes.length - shown;
    return {
      form: 'patch',
      patch,
      note: more > 0 ? `${more} more ${more === 1 ? 'file differs' : 'files differ'}.` : null,
      missing: false,
    };
  }

  async restore(folderId: string, versionId: string) {
    const out = await this.svc.restoreCheckpoint(folderId, versionId);
    const rows = await this.svc.history(folderId, 1);
    const n = out.counts.put_back + out.counts.removed;
    return {
      outcome: 'restored' as const,
      version_id: rows[0]?.commit ?? versionId,
      message:
        n === 0
          ? 'The folder was already as this checkpoint had it.'
          : `${n} ${n === 1 ? 'file is' : 'files are'} back as at this checkpoint.${
              out.counts.kept
                ? ` ${out.counts.kept} you changed since ${out.counts.kept === 1 ? 'was' : 'were'} kept.`
                : ''
            } This is a new checkpoint, so it can be undone.`,
    };
  }

  attach(marks: { keeps(): Promise<Set<string>> }): void {
    this.svc.setKeeps(() => marks.keeps());
  }

  async size() {
    if (!(await this.svc.enabled())) return { bytes: null, count: null };
    const u = await this.svc.usage();
    return { bytes: u.total_bytes, count: u.folders.reduce((n, f) => n + f.size.checkpoints, 0) };
  }
}
