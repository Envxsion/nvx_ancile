/**
 * ------------------------------------------------------------------
 *  Title    |  Undo: checkpoints per run and step, and the undo itself
 *  Ref      |  spec LB5 (items 3 to 9) · FB review
 *           |  16 Nov, C5 · HI1 (restore never destroys)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  One service for every engine. A run's tools call
 *           |  `begin` before the first step that could write and
 *           |  `step` after each one; the service keeps a baseline and
 *           |  a checkpoint per step in the folder's shadow store, and
 *           |  a record per run (<data>/undo/runs/<run>.json). The person
 *           |  can undo a step or a run, go back to a message, and redo.
 *  How      |  An undo works on what a set of commits changed: per
 *           |  file, the version before the first change and after the
 *           |  last. A file whose bytes are neither is "changed since"
 *           |  and kept unless the person takes the undo. A "Before
 *           |  undo" checkpoint is taken first, so Redo can return to
 *           |  it, and an "Undone" one after: an undo is a new point in
 *           |  history, never an edit. The project's git refs go back
 *           |  only when asked, after the files (refs.ts).
 *  Note     |  Called by the person from the paired window (routes.ts),
 *           |  never by an agent. A store that cannot be made (no git, a
 *           |  full disk) turns Undo off for that run and breaks nothing.
 * ------------------------------------------------------------------
 */

import { randomBytes } from 'node:crypto';
import { readdir, readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import type { AncileError } from '@nvx/contracts';
import { gitBinary } from '../git/binary';
import { logFor } from '../obs/logger';
import { coverLine, type Effect } from './effects';
import { finishPlan, mergeOutcome } from './finish';
import { missingGit } from './git';
import { fileHeld, hasBaseline, isRebuildable } from './holds';
import { Records } from './records';
import { recordRefs } from './refs';
import { aggregate, planFrom, type Span, spansBetween } from './restore';
import { EXCLUDED_FOLDERS } from './rules';
import { type CheckpointMeta, EMPTY_TREE, ShadowStore, type StoreSize } from './store';
import {
  type FolderRec,
  nothing,
  type RunCover,
  type RunRec,
  type StepRec,
  stale,
  type UndoDeps,
  type UndoOutcome,
  type UndoRecord,
  type UndoRequest,
  undoNotFound,
} from './types';

export * from './types';

const log = logFor('undo');

/** When each rebuildable folder at the root of `folder` last changed; a folder that is not there is left out. */
async function excludedMarks(folder: string): Promise<Record<string, number>> {
  const out: Record<string, number> = {};
  for (const name of EXCLUDED_FOLDERS) {
    const st = await stat(join(folder, name)).catch(() => null);
    if (st?.isDirectory()) out[name] = st.mtimeMs;
  }
  return out;
}

export class UndoService {
  private readonly stores = new Map<string, Promise<ShadowStore>>();
  private readonly begun = new Map<string, Promise<void>>();
  private gitOk: boolean | null = null;
  private off: 'git' | null = null;
  private lastCheckpointAt = 0;
  /** Stores that got a checkpoint since they were last packed. */
  private readonly touched = new Set<string>();
  /** The history view's "kept forever" marks (history/plug.ts hands them over): tidying never forgets those. */
  private keeps: (() => Promise<ReadonlySet<string>>) | null = null;

  private readonly rec: Records;

  constructor(private readonly deps: UndoDeps) {
    this.rec = new Records(deps.root);
  }

  private now = () => (this.deps.now ?? Date.now)();

  /** Is git here? Probed once; Undo is off with a plain line when it is not. */
  async enabled(): Promise<boolean> {
    if (this.gitOk !== null) return this.gitOk;
    try {
      // The git Core runs (git/binary.ts), wherever it is: not only the one on PATH.
      this.gitOk = (await gitBinary().locate()) !== null;
    } catch {
      this.gitOk = false;
    }
    if (!this.gitOk) {
      this.off = 'git';
      log.warn({}, 'git is not installed: Undo is off');
    }
    return this.gitOk;
  }

  get offReason(): 'git' | null {
    return this.off;
  }

  /** AZ1 (undo/holds.ts): could Undo put this file back if a run deleted it? Every doubt says no. */
  holds(file: string, roots: readonly string[]): Promise<boolean> {
    return fileHeld(async () => (await this.enabled()) && this.deps.diskLevel?.() !== 'paused', file, roots);
  }
  /** AZ1: a file inside a covered folder that a build makes again (node_modules, dist): deleting it loses nothing. */
  readonly rebuildable = isRebuildable;
  /** AZ1: take (or confirm) this run's baseline of a folder before a step that changes it runs. A failed begin() is a no. */
  async ensureBaseline(runId: string | null, folder: string): Promise<boolean> {
    const id = runId ?? `adhoc_${randomBytes(6).toString('hex')}`;
    await this.begin({ runId: id, folder, engine: 'auto' });
    return this.baselineOf(id, folder);
  }
  /** AZ1: has this run's baseline of a folder been taken? */
  async baselineOf(runId: string | null, folder: string): Promise<boolean> {
    return !!runId && hasBaseline(await this.rec.run(runId), folder);
  }
  /** Force the probe's answer (tests, and a restart after git is installed). */
  setGit(ok: boolean | null): void {
    this.gitOk = ok;
    this.off = ok === false ? 'git' : null;
  }

  /* ---- stores and records ---------------------------------------------------- */

  private storeFor(folder: string): Promise<ShadowStore> {
    let p = this.stores.get(folder);
    if (!p) {
      p = ShadowStore.open(this.deps.root, folder, this.deps.extraExclude?.(folder) ?? []);
      p.catch(() => this.stores.delete(folder));
      this.stores.set(folder, p);
    }
    return p;
  }

  private byId = new Map<string, ShadowStore>();
  private async storeById(id: string, path: string): Promise<ShadowStore> {
    const known = this.byId.get(id);
    if (known) return known;
    const s = await this.storeFor(path);
    this.byId.set(id, s);
    return s;
  }

  private async ensureRun(runId: string, engine: string, model?: string): Promise<RunRec> {
    const known = await this.rec.run(runId);
    if (known) return known;
    const info = (await this.deps.runInfo?.(runId).catch(() => null)) ?? null;
    const r: RunRec = {
      v: 1,
      runId,
      threadId: info?.threadId ?? null,
      userMessageId: info?.userMessageId ?? null,
      answerMessageId: info?.answerMessageId ?? null,
      engine: info?.engine ?? engine,
      model: info?.model ?? model ?? null,
      startedAt: this.now(),
      folders: {},
      effects: [],
    };
    this.rec.put(r);
    return r;
  }

  private meta(r: RunRec, m: CheckpointMeta): CheckpointMeta {
    return {
      ...m,
      run: r.runId,
      engine: r.engine,
      ...(r.model && { model: r.model }),
      ...(r.threadId && { thread: r.threadId }),
      ...(r.userMessageId && { message: r.userMessageId }),
      ...(r.answerMessageId && { answer: r.answerMessageId }),
    };
  }

  /* ---- the hooks an engine calls --------------------------------------------- */

  /**
   * Take the baseline for a run in a folder, once: before the run's first step that could write. Never throws:
   * a store that cannot be made turns Undo off for that run and the run goes on.
   */
  begin(a: { runId: string; folder: string; engine: string; model?: string }): Promise<void> {
    const key = `${a.runId}\0${a.folder}`;
    let p = this.begun.get(key);
    if (!p) {
      p = this.beginNow(a).catch((err) => {
        this.begun.delete(key);
        log.warn({ err: (err as Error).message, run_id: a.runId }, 'could not take the baseline checkpoint');
        if ((err as AncileError)?.code === 'undo.git_missing') {
          this.gitOk = false;
          this.off = 'git';
        }
      });
      this.begun.set(key, p);
    }
    return p;
  }

  private async beginNow(a: {
    runId: string;
    folder: string;
    engine: string;
    model?: string;
  }): Promise<void> {
    if (!(await this.enabled())) return;
    const r = await this.ensureRun(a.runId, a.engine, a.model);
    if (this.deps.diskLevel?.() === 'paused') {
      r.paused = true;
      await this.rec.save(r);
      return;
    }
    const store = await this.storeFor(a.folder);
    this.byId.set(store.id, store);
    if (r.folders[store.id]) return;
    const cp = await store.checkpoint(this.meta(r, { kind: 'baseline', subject: 'Before the run' }));
    this.lastCheckpointAt = this.now();
    r.folders[store.id] = {
      id: store.id,
      path: store.folder,
      base: cp.commit,
      steps: [],
      refs: await recordRefs(store.folder).catch(() => null),
      protectedTouched: [],
      excluded: await excludedMarks(store.folder),
      large: [],
      nested: [],
    };
    await this.rec.save(r);
  }

  /** After a step that could have written: a checkpoint, skipped when the tree did not change. Never throws. */
  async step(a: {
    runId: string;
    folder: string;
    call: string;
    tool: string;
    engine?: string;
    effects?: Effect[];
  }): Promise<{ changed: boolean; commit: string | null }> {
    try {
      if (!(await this.enabled())) return { changed: false, commit: null };
      await this.begin({ runId: a.runId, folder: a.folder, engine: a.engine ?? 'engine' });
      const r = await this.rec.run(a.runId);
      if (!r) return { changed: false, commit: null };
      if (a.effects?.length) r.effects.push(...a.effects.map((e) => ({ ...e, call: a.call })));
      const store = await this.storeFor(a.folder);
      const f = r.folders[store.id];
      if (!f) {
        await this.rec.save(r);
        return { changed: false, commit: null };
      }
      if (this.deps.diskLevel?.() === 'paused') {
        r.paused = true;
        await this.rec.save(r);
        return { changed: false, commit: null };
      }
      const cp = await store.checkpoint(
        this.meta(r, { kind: 'step', step: a.call, tool: a.tool, subject: `Step: ${a.tool}` }),
      );
      this.lastCheckpointAt = this.now();
      if (cp.changed) this.touched.add(store.id);
      f.steps.push({
        call: a.call,
        tool: a.tool,
        commit: cp.changed ? cp.commit : null,
        at: cp.at,
        ...(a.engine && { engine: a.engine }),
      });
      await this.notStored(r, f, cp.notStored);
      await this.rec.save(r);
      return { changed: cp.changed, commit: cp.changed ? cp.commit : null };
    } catch (err) {
      log.warn({ err: (err as Error).message, run_id: a.runId }, 'could not take a step checkpoint');
      return { changed: false, commit: null };
    }
  }

  /** Effects of a step that touched no folder (a push, a message sent). */
  async noteEffects(runId: string, effects: Effect[], engine = 'engine'): Promise<void> {
    if (!effects.length) return;
    const r = await this.ensureRun(runId, engine);
    r.effects.push(...effects);
    await this.rec.save(r);
  }

  private async notStored(
    r: RunRec,
    f: FolderRec,
    ns: { protected: string[]; large: { path: string; bytes: number }[]; nested: string[] },
  ): Promise<void> {
    for (const p of ns.protected) {
      if (f.protectedTouched.includes(p) || f.protectedTouched.length >= 50) continue;
      const st = await stat(join(f.path, ...p.split('/'))).catch(() => null);
      if (st && st.mtimeMs >= r.startedAt - 2_000) f.protectedTouched.push(p);
    }
    for (const l of ns.large) {
      if (f.large.some((x) => x.path === l.path) || f.large.length >= 50) continue;
      const st = await stat(join(f.path, ...l.path.split('/'))).catch(() => null);
      if (st && st.mtimeMs >= r.startedAt - 2_000) f.large.push(l);
    }
    for (const p of ns.nested) if (!f.nested.includes(p) && f.nested.length < 20) f.nested.push(p);
  }

  /** The commits one folder's steps made, with what each changed. */
  private async stepChanges(store: ShadowStore, f: FolderRec) {
    const commits = f.steps.flatMap((s) => (s.commit ? [s.commit] : []));
    if (!commits.length) return { all: [], mine: new Set<string>() };
    const log_ = await store.commits();
    const index = new Map(log_.map((c, i) => [c.commit, i]));
    const oldest = Math.max(...commits.map((c) => index.get(c) ?? -1));
    const first = log_[oldest];
    const head = await store.headCommit();
    if (!first || !head) return { all: [], mine: new Set<string>() };
    // To HEAD, not to our last step: what others did to the same files afterwards makes a file "changed since".
    const all = await store.rangeChanges(first.parent, head);
    // A baseline or a "before undo" checkpoint holds what the person changed between runs: it belongs to no run.
    const runOf = (sha: string) => {
      const t = log_[index.get(sha) ?? -1]?.trailers ?? {};
      return t['Ancile-Kind'] === 'step' ? (t['Ancile-Run'] ?? null) : null;
    };
    return { all: all.map((c) => ({ ...c, run: runOf(c.commit) })), mine: new Set(commits) };
  }

  /** Spans for a set of this run's commits: all its steps, or those `pick` chooses. */
  private async spansFor(
    store: ShadowStore,
    f: FolderRec,
    pick?: (s: StepRec, index: number) => boolean,
  ): Promise<{ spans: Map<string, Span>; perStep: Map<string, number> }> {
    const { all, mine } = await this.stepChanges(store, f);
    const wanted = pick
      ? new Set(f.steps.flatMap((s, i) => (s.commit && pick(s, i) ? [s.commit] : [])))
      : mine;
    const perStep = new Map<string, number>();
    for (const c of all) if (mine.has(c.commit)) perStep.set(c.commit, c.changes.length);
    return { spans: aggregate(all, (c) => wanted.has(c)), perStep };
  }

  async covers(runId: string): Promise<RunCover> {
    const off = this.off;
    const r = await this.rec.run(runId);
    const empty: RunCover = {
      run_id: runId,
      enabled: !off,
      off,
      ...coverLine({
        restored: 0,
        removed: 0,
        effects: r?.effects ?? [],
        protectedCount: 0,
        largePaths: [],
        off,
      }),
      files: { put_back: 0, removed: 0 },
      folders: [],
      undone: null,
    };
    if (!r) return empty;
    let put = 0;
    let removed = 0;
    let prot = 0;
    const large: string[] = [];
    const excludedFolders: string[] = [];
    const folders: RunCover['folders'] = [];
    for (const f of Object.values(r.folders)) {
      const store = await this.storeById(f.id, f.path).catch(() => null);
      if (!store) continue;
      const { spans, perStep } = await this.spansFor(store, f);
      for (const s of spans.values()) {
        if ((s.from?.sha ?? null) === (s.to?.sha ?? null)) continue;
        if (s.from) put++;
        else removed++;
      }
      prot += f.protectedTouched.length;
      large.push(...f.large.map((l) => l.path));
      const now = await excludedMarks(f.path);
      for (const [name, at] of Object.entries(now))
        if (f.excluded && (f.excluded[name] === undefined || at > f.excluded[name]))
          excludedFolders.push(name);
      folders.push({
        id: f.id,
        path: f.path,
        steps: f.steps.map((s) => ({
          call: s.call,
          tool: s.tool,
          files: s.commit ? (perStep.get(s.commit) ?? 0) : 0,
        })),
      });
    }
    const off2 = off ?? (r.paused ? 'disk' : null);
    const line = coverLine({
      restored: put,
      removed,
      effects: r.effects,
      protectedCount: prot,
      largePaths: large,
      excludedFolders,
      off: off2,
    });
    return {
      run_id: runId,
      enabled: !off,
      off: off2,
      ...line,
      files: { put_back: put, removed },
      folders,
      undone: await this.lastUndoOf(runId),
    };
  }

  private async lastUndoOf(runId: string): Promise<RunCover['undone']> {
    const mine = (await this.rec.undos()).filter((u) => u.runId === runId && u.kind !== 'redo');
    const best = mine.sort((x, y) => y.at - x.at)[0];
    return best ? { undo_id: best.id, at: best.at, redone: !!best.redoneAt } : null;
  }

  async undoStep(runId: string, call: string, req: UndoRequest = {}): Promise<UndoOutcome> {
    const r = await this.rec.run(runId);
    if (!r) throw undoNotFound('that run');
    const has = Object.values(r.folders).some((f) => f.steps.some((s) => s.call === call && s.commit));
    if (!has) return nothing();
    return this.perform({
      kind: 'step',
      runId,
      step: call,
      req,
      folders: Object.values(r.folders).filter((f) => f.steps.some((s) => s.call === call && s.commit)),
      spans: (store, f) => this.spansFor(store, f, (s) => s.call === call).then((x) => x.spans),
      subject: 'Undo a step',
    });
  }

  /** Put the folder back as it was just after this step: undo every later step of the run. */
  async undoAfterStep(runId: string, call: string, req: UndoRequest = {}): Promise<UndoOutcome> {
    const r = await this.rec.run(runId);
    if (!r) throw undoNotFound('that run');
    const mark = (f: FolderRec) => f.steps.findIndex((s) => s.call === call);
    const folders = Object.values(r.folders).filter(
      (f) => mark(f) >= 0 && f.steps.some((s, i) => i > mark(f) && s.commit),
    );
    if (!folders.length) return nothing();
    return this.perform({
      kind: 'step',
      runId,
      step: call,
      req,
      folders,
      spans: (store, f) => this.spansFor(store, f, (_s, i) => i > mark(f)).then((x) => x.spans),
      subject: 'Go back to a step',
    });
  }

  async undoRun(runId: string, req: UndoRequest = {}): Promise<UndoOutcome> {
    const r = await this.rec.run(runId);
    if (!r) throw undoNotFound('that run');
    const folders = Object.values(r.folders).filter((f) => f.steps.some((s) => s.commit));
    if (!folders.length) return nothing();
    return this.perform({
      kind: 'run',
      runId,
      req,
      folders,
      spans: (store, f) => this.spansFor(store, f).then((x) => x.spans),
      subject: 'Undo a run',
    });
  }

  /** Go back to the state before the run that answered this message, and every run since in the thread. */
  async revertToMessage(messageId: string, req: UndoRequest = {}): Promise<UndoOutcome> {
    const known = await this.rec.all();
    const answering = known
      .filter((r) => r.userMessageId === messageId)
      .sort((a, b) => a.startedAt - b.startedAt);
    const first = answering[0];
    if (!first) throw undoNotFound('a run for that message');
    const since = known.filter((r) => r.threadId === first.threadId && r.startedAt >= first.startedAt);
    // For each folder, the earliest baseline among those runs.
    const bases = new Map<string, FolderRec>();
    for (const r of since.sort((a, b) => a.startedAt - b.startedAt))
      for (const f of Object.values(r.folders)) if (!bases.has(f.id)) bases.set(f.id, f);
    if (!bases.size) return nothing();
    return this.perform({
      kind: 'message',
      runId: first.runId,
      messageId,
      req,
      folders: [...bases.values()],
      subject: 'Go back to a message',
      target: (f) => f.base,
    });
  }

  async redo(undoId: string, req: UndoRequest = {}): Promise<UndoOutcome> {
    const rec = await this.rec.undo(undoId);
    if (!rec) throw undoNotFound('that undo');
    if (rec.redoneAt) throw stale('That undo');
    const out = nothing();
    const redoneFolders: UndoRecord['folders'] = {};
    for (const [fid, f] of Object.entries(rec.folders)) {
      if (!f.after) continue;
      const store = await this.storeById(fid, f.path);
      const one = await store.locked(async () => {
        const expected = await store.treeOf(f.after as string);
        const target = await store.treeOf(f.before);
        const spans = spansBetween(await store.diffTrees(target, expected));
        const snap = req.preview ? await store.snapshotTreeNow() : null;
        const before = req.preview
          ? null
          : await store.checkpointNow({ kind: 'before-undo', subject: 'Before redo', undo: undoId });
        const cur = await store.lsTree(
          snap?.tree ?? (await store.treeOf((before as { commit: string }).commit)),
        );
        const plan = planFrom(spans, cur);
        return finishPlan(store, fid, plan, req, {
          before: before?.commit ?? null,
          undoId: rec.id,
          sub: 'Redo',
        });
      });
      mergeOutcome(out, one.outcome, fid);
      if (one.after) redoneFolders[fid] = { path: f.path, before: f.before, after: one.after, refs: [] };
    }
    out.state = out.files.length ? (req.preview ? 'preview' : 'done') : 'nothing';
    if (!req.preview && out.state === 'done') {
      rec.redoneAt = this.now();
      await this.rec.saveUndo(rec);
      out.undo_id = undoId;
    }
    return out;
  }

  private async perform(job: {
    kind: 'step' | 'run' | 'message';
    runId: string;
    step?: string;
    messageId?: string;
    req: UndoRequest;
    folders: FolderRec[];
    subject: string;
    spans?: (store: ShadowStore, f: FolderRec) => Promise<Map<string, Span>>;
    target?: (f: FolderRec) => string;
  }): Promise<UndoOutcome> {
    if (!(await this.enabled())) throw missingGit();
    const { req } = job;
    const out = nothing();
    const undoId = `und_${randomBytes(8).toString('hex')}`;
    const rec: UndoRecord = {
      v: 1,
      id: undoId,
      at: this.now(),
      kind: job.kind,
      runId: job.runId || null,
      messageId: job.messageId ?? null,
      step: job.step ?? null,
      folders: {},
    };
    for (const f of job.folders) {
      if (req.folderId && req.folderId !== f.id) continue;
      const store = await this.storeById(f.id, f.path);
      const r = await this.rec.run(job.runId);
      const one = await store.locked(async () => {
        const prevHead = await store.headCommit();
        let spans: Map<string, Span>;
        if (job.target) {
          const targetTree = await store.treeOf(job.target(f));
          const expected = prevHead ? await store.treeOf(prevHead) : EMPTY_TREE;
          spans = spansBetween(await store.diffTrees(targetTree, expected));
        } else spans = await (job.spans as NonNullable<typeof job.spans>)(store, f);
        if (req.only) {
          const want = new Set(req.only.map((p) => p.toLowerCase()));
          spans = new Map([...spans].filter(([p]) => want.has(p.toLowerCase())));
        }
        const snap = req.preview ? await store.snapshotTreeNow() : null;
        const before = req.preview
          ? null
          : await store.checkpointNow({
              kind: 'before-undo',
              subject: 'Before undo',
              undo: undoId,
              ...(r && { run: r.runId }),
            });
        const curTree = snap?.tree ?? (await store.treeOf((before as { commit: string }).commit));
        const cur = await store.lsTree(curTree);
        const plan = planFrom(spans, cur);
        return finishPlan(store, f.id, plan, req, {
          before: before?.commit ?? null,
          undoId,
          sub: job.subject,
          refs: f.refs,
        });
      });
      mergeOutcome(out, one.outcome, f.id);
      if (!req.preview && one.after)
        rec.folders[f.id] = {
          path: f.path,
          before: one.beforeCommit ?? '',
          after: one.after,
          refs: one.outcome.refs?.applied ? one.outcome.refs.changes : [],
        };
    }
    const touched = out.counts.put_back + out.counts.removed + out.counts.kept + out.counts.failed;
    if (req.preview) {
      out.state = touched || out.refs?.changes.length ? 'preview' : 'nothing';
      return out;
    }
    out.state = touched ? 'done' : 'nothing';
    if (out.state === 'done' && Object.keys(rec.folders).length) {
      await this.rec.saveUndo(rec);
      out.undo_id = undoId;
      out.redo = true;
      if (job.kind !== 'message')
        for (const f of job.folders)
          await this.deps
            .onUndone?.({
              runId: job.runId,
              folder: f.path,
              files: out.files.filter((x) => x.folder_id === f.id && x.action !== 'keep'),
            })
            .catch(() => undefined);
    }
    return out;
  }

  /** The sha-256 of each path's bytes in a run's baseline (null where the file did not exist), for the task state. */
  async baseHashes(
    runId: string,
    folder: string,
    paths: string[],
    hash: (bytes: Uint8Array) => string,
  ): Promise<Map<string, string | null>> {
    const out = new Map<string, string | null>(paths.map((p) => [p, null]));
    const r = await this.rec.run(runId);
    const store = await this.storeFor(folder);
    const f = r?.folders[store.id];
    if (!f) return out;
    const tree = await store.lsTree(await store.treeOf(f.base));
    const want = new Map<string, string[]>();
    for (const p of paths) {
      const e = tree.get(p);
      if (e) want.set(e.sha, [...(want.get(e.sha) ?? []), p]);
    }
    await store.blobs([...want.keys()], async (sha, data) => {
      for (const p of want.get(sha) ?? []) out.set(p, hash(data));
    });
    return out;
  }

  /** The folder a store watches, from its own record; null when there is none. */
  async folderPath(folderId: string): Promise<string | null> {
    const raw = await readFile(join(this.deps.root, folderId, 'ancile-store.json'), 'utf8').catch(() => null);
    return raw ? ((JSON.parse(raw) as { folder: string }).folder ?? null) : null;
  }

  /** Every store under the data folder, with the folder it watches. */
  private async allStores(): Promise<{ id: string; path: string }[]> {
    const out: { id: string; path: string }[] = [];
    for (const id of await readdir(this.deps.root).catch(() => [] as string[])) {
      const path = await this.folderPath(id);
      if (path) out.push({ id, path });
    }
    return out;
  }

  /** A folder's checkpoints for the history view, newest first. */
  async history(folderId: string, limit = 100) {
    const path = await this.folderPath(folderId);
    if (!path) return [];
    const store = await this.storeById(folderId, path);
    return (await store.commits()).slice(0, limit).map((c) => ({
      commit: c.commit,
      at: c.at,
      kind: c.trailers['Ancile-Kind'] ?? 'step',
      subject: c.subject,
      run: c.trailers['Ancile-Run'] ?? null,
      step: c.trailers['Ancile-Step'] ?? null,
      engine: c.trailers['Ancile-Engine'] ?? null,
      model: c.trailers['Ancile-Model'] ?? null,
      message: c.trailers['Ancile-Message'] ?? null,
    }));
  }

  /** Go back to the folder as one checkpoint held it (the history view's Restore): a new point, never an edit. */
  async restoreCheckpoint(folderId: string, commit: string, req: UndoRequest = {}): Promise<UndoOutcome> {
    const path = await this.folderPath(folderId);
    if (!path) throw undoNotFound('that folder');
    const stub: FolderRec = {
      id: folderId,
      path,
      base: commit,
      steps: [],
      refs: null,
      protectedTouched: [],
      large: [],
      nested: [],
    };
    return this.perform({
      kind: 'message',
      runId: '',
      req,
      folders: [stub],
      subject: 'Restore a checkpoint',
      target: (f) => f.base,
    });
  }

  /** The files that differ between one checkpoint and the folder's latest, for the history view's compare. */
  async compareCheckpoint(folderId: string, commit: string) {
    const path = await this.folderPath(folderId);
    if (!path) return null;
    const store = await this.storeById(folderId, path);
    const head = await store.headCommit();
    if (!head) return null;
    const changes = await store.diffTrees(await store.treeOf(commit), await store.treeOf(head));
    return { store, changes };
  }

  /** What the stores use on disk, per folder. */
  async usage(): Promise<{ total_bytes: number; folders: { id: string; path: string; size: StoreSize }[] }> {
    const out: { id: string; path: string; size: StoreSize }[] = [];
    for (const { id, path } of await this.allStores()) {
      try {
        out.push({ id, path, size: await (await this.storeById(id, path)).size() });
      } catch {
        // a folder that is gone: its store stays until tidied
      }
    }
    return { total_bytes: out.reduce((n, f) => n + f.size.total_bytes, 0), folders: out };
  }

  /** Idle upkeep: pack when enough has been added, forget checkpoints older than `keepDays` (never the disk-full case). */
  async maintain(keepDays = 30, force = false): Promise<{ packed: number; forgotten: number }> {
    let packed = 0;
    let forgotten = 0;
    if (!force && this.now() - this.lastCheckpointAt < 60_000) return { packed, forgotten };
    const cutoff = this.now() - keepDays * 86_400_000;
    // An unreadable list is not an empty one: forgetting a checkpoint kept on purpose cannot be undone,
    // so without the list we pack but do not tidy, and the next pass tries again.
    let kept: ReadonlySet<string> | null = new Set<string>();
    try {
      kept = (await this.keeps?.()) ?? kept;
    } catch (err) {
      kept = null;
      log.warn(
        { err: err instanceof Error ? err.message : String(err) },
        'could not read the kept-forever list, so old checkpoints are not tidied this time',
      );
    }
    for (const { id, path } of await this.allStores()) {
      const store = await this.storeById(id, path).catch(() => null);
      if (!store) continue;
      if (this.touched.delete(id)) {
        await store.gc().catch(() => undefined);
        packed++;
      }
      if (!kept) continue;
      const mine = new Set(
        [...kept].flatMap((k) => (k.startsWith(`checkpoint|${id}|`) ? [k.split('|')[2] as string] : [])),
      );
      forgotten += await store.tidy(cutoff, mine).catch(() => 0);
    }
    if (forgotten) await this.rec.forgetBefore(cutoff);
    return { packed, forgotten };
  }

  /** Hand over the history view's "kept forever" marks. */
  setKeeps(fn: () => Promise<ReadonlySet<string>>): void {
    this.keeps = fn;
  }

  /** A run's folder store, for the lab's diff and the task state (what the run changed against its baseline). */
  async diffAgainstBase(runId: string, folderPath: string) {
    const r = await this.rec.run(runId);
    if (!r) return null;
    const store = await this.storeFor(folderPath);
    const f = r.folders[store.id];
    if (!f) return null;
    return store.locked(async () => {
      const snap = await store.snapshotTreeNow();
      const base = await store.treeOf(f.base);
      const changes = await store.diffTrees(base, snap.tree);
      return { store, changes, base, current: snap.tree };
    });
  }

  /** The store for a folder (the lab's diff, tests). */
  openStore = (folder: string): Promise<ShadowStore> => this.storeFor(folder);
}
