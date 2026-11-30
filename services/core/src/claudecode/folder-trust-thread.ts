/**
 * ------------------------------------------------------------------
 *  Title    |  Claude Code: folder trust, per thread
 *  Ref      |  folder-trust.ts · GET, POST and DELETE
 *           |  /claude-code/threads/:id/folder-trust · FB review A4
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  The routes speak in threads; folder trust is per folder.
 *           |  This finds the folder a thread's session runs in, reads
 *           |  or changes its trust, and closes the thread's open
 *           |  session when the answer changes what the next one may
 *           |  load (a session started without the folder's settings
 *           |  is closed on trust; one started with them, on forget).
 *  How      |  live.ts hands over what it alone knows: the open
 *           |  session's handle state (untrusted, busy, close). A
 *           |  thread without files has no folder to trust.
 * ------------------------------------------------------------------
 */

import type { ClaudeCodeFolderTrust as FolderTrustView } from '@nvx/contracts';
import { notFound } from '../obs/errors';
import type { ThreadRepo } from '../threads/repo';
import { ccErrors } from './errors';
import type { ClaudeCodeFolderTrust } from './folder-trust';

/** What live.ts knows about a thread's open session. */
export interface TrustSession {
  /** The handle was started without the folder's own settings. */
  untrusted: boolean;
  /** A turn is running: the handle is left alone, and the next turn opens anew. */
  busy: boolean;
  close(): Promise<void>;
}

export interface ThreadFolderTrustDeps {
  threads: Pick<ThreadRepo, 'getThread'>;
  trust: ClaudeCodeFolderTrust | undefined;
  session: (threadId: string) => TrustSession | null;
}

export class ThreadFolderTrust {
  constructor(private readonly deps: ThreadFolderTrustDeps) {}

  /** What the thread's folder wants to run, and whether it loads. */
  async read(threadId: string): Promise<FolderTrustView> {
    const { cwd } = await this.target(threadId);
    return this.module().read(cwd);
  }

  /** The person trusts the folder as the card showed it (its hash). */
  async trust(threadId: string, hash: string): Promise<FolderTrustView> {
    const { cwd, session } = await this.target(threadId);
    const view = await this.module().trust(cwd, hash);
    if (session?.untrusted && !session.busy) await session.close();
    return view;
  }

  /**
   * GH1e: "Don't ask again for this folder", for the settings as the card showed them (their hash). The folder
   * stays untrusted, so an open session is left alone: nothing about what it loads changes.
   */
  async dismiss(threadId: string, hash: string): Promise<FolderTrustView> {
    const { cwd } = await this.target(threadId);
    return this.module().dismiss(cwd, hash);
  }

  /** The way back from dismiss(): the card is shown again for this thread's folder. */
  async askAgain(threadId: string): Promise<FolderTrustView> {
    const { cwd } = await this.target(threadId);
    return this.module().askAgain(cwd);
  }

  /** Stop trusting the folder: the next session loads the person's user settings only. */
  async forget(threadId: string): Promise<FolderTrustView> {
    const { cwd, session } = await this.target(threadId);
    const view = await this.module().forget(cwd);
    if (session && !session.untrusted && !session.busy) await session.close();
    return view;
  }

  private module(): ClaudeCodeFolderTrust {
    if (!this.deps.trust) throw ccErrors.sdkUnavailable('folder trust is not running in this Core');
    return this.deps.trust;
  }

  private async target(threadId: string): Promise<{ cwd: string; session: TrustSession | null }> {
    const thread = await this.deps.threads.getThread(threadId);
    if (!thread) throw notFound('That thread');
    const cc = thread.settings.claude_code;
    if (!cc?.cwd || cc.no_files) throw ccErrors.notBound();
    return { cwd: cc.cwd, session: this.deps.session(threadId) };
  }
}
