/**
 * ------------------------------------------------------------------
 *  Title    |  Where a thread is stored, and cleaning up engine copies
 *  Ref      |  ROADMAP CS1 · contracts/stored-in.ts · docs/storage.md
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Say where a thread's words are kept: NVX Ancile's own
 *           |  data folder always, and each Claude Code session file
 *           |  that holds a copy of the turns it handled. Delete the
 *           |  copies Ancile made for the thread when you ask.
 *  How      |  The thread's sessions are its bound session, the forks
 *           |  bound to it in the Claude Code store, and every session
 *           |  its messages name. Each is looked up only by its own
 *           |  name inside Claude Code's projects folder
 *           |  (findTranscript). A session is "made here" when the
 *           |  thread was started in NVX Ancile, or when every answer
 *           |  the thread holds from it was written by a live turn
 *           |  here; otherwise it is yours from the terminal and is
 *           |  deleted only when you tick it.
 *  Note     |  Never touched: a symlink or anything not a plain file,
 *           |  anything that resolves outside the projects folder, a
 *           |  session in a folder you excluded, a session answering
 *           |  now. When the thread's own session goes, its next
 *           |  Claude Code turn starts a new one given the thread so
 *           |  far (fresh_next). Deleting a thread does not yet offer
 *           |  this: TODO(phase-3): offer it from Delete and from the
 *           |  Trash purge (CS1's row).
 * ------------------------------------------------------------------
 */

import { lstat, readdir, realpath, rm, unlink } from 'node:fs/promises';
import { basename, dirname, join, relative, sep } from 'node:path';
import {
  AncileError,
  CleanEngineCopiesRequest,
  type CleanEngineCopiesResult,
  type CopyKeep,
  type EngineCopy,
  type StoredIn,
} from '@nvx/contracts';
import { Hono } from 'hono';
import type { AppEnv } from '../app';
import { isPendingSession } from '../claudecode/live';
import type { CcProvenance } from '../claudecode/map';
import type { SessionBinding } from '../claudecode/store';
import { findTranscript } from '../claudecode/transcript';
import { body } from '../http/body';
import { notFound } from '../obs/errors';
import { log } from '../obs/logger';
import type { MessageRecord, ThreadRecord, ThreadRepo } from './repo';

export interface StoredInDeps {
  workspaceId: string;
  /** NVX Ancile's data folder. */
  dataDir: string;
  threads: Pick<ThreadRepo, 'getThread' | 'messages' | 'patchThread'>;
  /** Claude Code sessions bound to threads (claudecode/store.ts). */
  sessions: () => Promise<SessionBinding[]>;
  /** Forget a session whose file was deleted. */
  forgetSession?: (sessionId: string) => Promise<unknown>;
  /** Claude Code's own folder (~/.claude or CLAUDE_CONFIG_DIR). */
  claudeDir: () => string;
  /** Claude Code's projects folder, where its sessions are. */
  projectsDir: () => Promise<string>;
  /** Is this folder in Excluded folders? */
  excluded: (cwd: string) => Promise<boolean>;
  /** Is the session answering now, here or in a terminal? */
  busy: (threadId: string, sessionId: string, cwd: string | null) => Promise<boolean>;
  notebookPrivate: (id: string) => Promise<boolean>;
}

const ccOf = (m: MessageRecord) => m.provenance?.claude_code as CcProvenance | undefined;

/** The thread's Claude Code sessions, in the order they first appear, each with whether Ancile made it. */
export function threadSessions(
  thread: ThreadRecord,
  msgs: MessageRecord[],
  bound: SessionBinding[],
): { session_id: string; cwd: string | null; made_here: boolean }[] {
  const b = thread.settings.claude_code;
  const cwd = b?.cwd ?? null;
  const ids: string[] = [];
  const add = (id: string | null | undefined) => {
    if (id && !isPendingSession(id) && !ids.includes(id)) ids.push(id);
  };
  add(b?.session_id);
  for (const s of bound) if (s.thread_id === thread.id) add(s.session_id);
  for (const m of msgs) if (!m.deleted_at) add(ccOf(m)?.session_id);
  const startedHere = b?.started_in === 'ancile';
  return ids.map((id) => {
    const answers = msgs.filter((m) => m.role === 'assistant' && ccOf(m)?.session_id === id);
    const made_here = startedHere || (answers.length > 0 && answers.every((m) => ccOf(m)?.live === true));
    return { session_id: id, cwd: bound.find((s) => s.session_id === id)?.cwd ?? cwd, made_here };
  });
}

/** True when `p` is a plain file (not a link) that really sits inside `root`. */
async function plainInside(p: string, root: string): Promise<boolean> {
  try {
    const st = await lstat(p);
    if (!st.isFile() || st.isSymbolicLink()) return false;
    const [rp, rr] = await Promise.all([realpath(p), realpath(root)]);
    const rel = relative(rr, rp);
    return !!rel && !rel.startsWith('..') && !rel.includes(`..${sep}`) && rel.split(sep).length === 2;
  } catch {
    return false;
  }
}

export class StoredInService {
  constructor(private readonly deps: StoredInDeps) {}

  private async thread(id: string): Promise<ThreadRecord> {
    const t = await this.deps.threads.getThread(id);
    if (!t || t.workspace_id !== this.deps.workspaceId) throw notFound('That thread');
    return t;
  }

  private async copies(t: ThreadRecord, msgs: MessageRecord[]): Promise<EngineCopy[]> {
    const sessions = threadSessions(t, msgs, await this.deps.sessions());
    if (!sessions.length) return [];
    const root = await this.deps.projectsDir();
    const out: EngineCopy[] = [];
    for (const s of sessions) {
      const found = await findTranscript(root, s.session_id);
      let bytes: number | null = null;
      let safe = false;
      if (found) {
        safe = await plainInside(found, root);
        bytes = await lstat(found).then(
          (st) => st.size,
          () => null,
        );
      }
      const keep: CopyKeep | null =
        found && !safe
          ? 'outside'
          : s.cwd && (await this.deps.excluded(s.cwd))
            ? 'excluded'
            : (await this.deps.busy(t.id, s.session_id, s.cwd))
              ? 'busy'
              : s.made_here
                ? null
                : 'yours';
      out.push({
        engine: 'claude_code',
        session_id: s.session_id,
        path: found,
        exists: !!found,
        bytes,
        cwd: s.cwd,
        made_here: s.made_here,
        keep,
      });
    }
    return out;
  }

  async storedIn(threadId: string): Promise<StoredIn> {
    const t = await this.thread(threadId);
    const msgs = await this.deps.threads.messages(t.id);
    const copies = await this.copies(t, msgs);
    // Claude Code as a model (Mode A) runs in Ancile's own folder and writes no session.
    const modelMode = msgs.some(
      (m) => m.role === 'assistant' && (m.model_id ?? '').startsWith('claude-code/'),
    );
    const priv = t.notebook_id ? await this.deps.notebookPrivate(t.notebook_id).catch(() => true) : false;
    const anyCopy = copies.some((c) => c.exists);
    return {
      ancile: { folder: this.deps.dataDir },
      engines: copies.length
        ? [{ engine: 'claude_code', folder: this.deps.claudeDir(), always_saves: true, copies }]
        : [],
      model_mode_only: modelMode && copies.length === 0,
      private_flag: priv && anyCopy,
    };
  }

  async clean(threadId: string, req: CleanEngineCopiesRequest): Promise<CleanEngineCopiesResult> {
    const t = await this.thread(threadId);
    const msgs = await this.deps.threads.messages(t.id);
    const copies = await this.copies(t, msgs);
    if (copies.some((c) => c.keep === 'busy') && copies.every((c) => c.keep === 'busy' || !c.exists))
      throw new AncileError({
        code: 'stored_in.busy',
        title: "This thread's Claude Code session is answering now",
        hint: 'Try again when it finishes. Nothing was deleted.',
        status: 409,
        errorClass: 'transient',
      });
    const deleted: string[] = [];
    const kept: CleanEngineCopiesResult['kept'] = [];
    const failed: string[] = [];
    for (const c of copies) {
      if (!c.exists || !c.path) continue;
      const go = c.keep === null || (c.keep === 'yours' && req.include_yours);
      if (!go) {
        kept.push({ session_id: c.session_id, keep: c.keep ?? 'yours' });
        continue;
      }
      try {
        await unlink(c.path);
        // Claude Code keeps a session's side files (sub-agents, large tool results) in a folder of the same name.
        const side = join(dirname(c.path), basename(c.path, '.jsonl'));
        const st = await lstat(side).catch(() => null);
        if (st?.isDirectory() && !st.isSymbolicLink()) await rm(side, { recursive: true, force: true });
        deleted.push(c.session_id);
        await this.deps.forgetSession?.(c.session_id)?.catch(() => undefined);
      } catch (err) {
        failed.push(c.path);
        log.warn(
          { err: (err as NodeJS.ErrnoException).code ?? 'error' },
          'an engine copy could not be deleted',
        );
      }
    }
    // The thread's own session is gone: its next turn starts a new one, given the thread so far.
    const b = t.settings.claude_code;
    const fresh = !!b && deleted.includes(b.session_id);
    if (fresh && b)
      await this.deps.threads.patchThread(t.id, { settings: { claude_code: { ...b, fresh_next: true } } });
    log.info({ thread_id: t.id, deleted: deleted.length, kept: kept.length }, 'cleaned up engine copies');
    if (failed.length)
      throw new AncileError({
        code: 'stored_in.failed',
        title: "Some of the engine's files could not be deleted",
        hint: 'The ones named here are still there. Close Claude Code if it has them open, then try again.',
        detail: failed.join('\n'),
        status: 500,
        errorClass: 'transient',
        context: { deleted },
      });
    return { deleted, kept, fresh_next: fresh };
  }
}

/** Every file under a folder, for tests and diagnostics. */
export async function filesUnder(dir: string): Promise<string[]> {
  const out: string[] = [];
  for (const e of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...(await filesUnder(p)));
    else out.push(p);
  }
  return out;
}

export function storedInRoutes(service: () => StoredInService) {
  const r = new Hono<AppEnv>();
  r.get('/threads/:id/stored-in', async (c) => c.json(await service().storedIn(c.req.param('id'))));
  r.post('/threads/:id/stored-in/clean', async (c) => {
    const req = await body(c, CleanEngineCopiesRequest);
    return c.json(await service().clean(c.req.param('id'), req));
  });
  return r;
}
