/**
 * ------------------------------------------------------------------
 *  Title    |  Handoff packs: asking the repository where it is
 *  Ref      |  ROADMAP.md CC5 (stale handoffs) · services/core/src/repos/git.ts
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Two questions a pack needs a repository for: what is
 *           |  its commit and branch now (written into the pack, and
 *           |  compared when it is loaded), and which commits came
 *           |  after the one the pack names.
 *  How      |  `RepoProbe` is the seam; `gitProbe` answers it with the
 *           |  repos module's own git runner (read-only commands, a
 *           |  timeout, no prompts) over the thread's project folder.
 *           |  A folder that is not a repository, or a commit that is
 *           |  no longer an ancestor of the head, answers null rather
 *           |  than guessing.
 *  Note     |  Nothing here changes a repository. Every external call
 *           |  goes through the git runner's timeouts.
 * ------------------------------------------------------------------
 */

import { repoRootOf, runGit } from '../repos/git';

export interface RepoNow {
  root: string;
  head: string;
  branch: string | null;
  dirty: boolean;
}

export interface RepoProbe {
  /** The repository of the thread's project folder now, or null when it has none. */
  now(threadId: string): Promise<RepoNow | null>;
  /**
   * The commits after `from` up to the head, newest first (at most `limit`), with the total. Null when `from` is
   * not an ancestor of the head (a rebase, another branch) or cannot be read.
   */
  between(
    root: string,
    from: string,
    limit: number,
  ): Promise<{ commits: { sha: string; subject: string }[]; total: number } | null>;
}

const SHA = /^[0-9a-f]{7,64}$/;

/** The probe over the project folder `folderOf` finds for a thread (null: the thread has no usable folder). */
export function gitProbe(folderOf: (threadId: string) => Promise<string | null>): RepoProbe {
  return {
    async now(threadId) {
      const dir = await folderOf(threadId).catch(() => null);
      if (!dir) return null;
      const root = await repoRootOf(dir).catch(() => null);
      if (!root) return null;
      const head = await runGit(root, ['rev-parse', 'HEAD'], { timeoutMs: 10_000 });
      const sha = head.stdout.trim();
      if (head.code !== 0 || !SHA.test(sha)) return null;
      const br = await runGit(root, ['rev-parse', '--abbrev-ref', 'HEAD'], { timeoutMs: 10_000 });
      const name = br.stdout.trim();
      const st = await runGit(root, ['status', '--porcelain', '--untracked-files=normal'], {
        timeoutMs: 15_000,
        maxBytes: 64 * 1024,
      });
      return {
        root,
        head: sha,
        branch: br.code === 0 && name && name !== 'HEAD' ? name : null,
        dirty: st.code === 0 ? st.stdout.trim().length > 0 || st.truncated : false,
      };
    },

    async between(root, from, limit) {
      if (!SHA.test(from)) return null;
      // Is the pack's commit an ancestor of the head? If not, the history was rewritten or moved.
      const anc = await runGit(root, ['merge-base', '--is-ancestor', from, 'HEAD'], { timeoutMs: 10_000 });
      if (anc.code !== 0) return null;
      const count = await runGit(root, ['rev-list', '--count', `${from}..HEAD`], { timeoutMs: 10_000 });
      const total = Number.parseInt(count.stdout.trim(), 10);
      if (count.code !== 0 || !Number.isFinite(total)) return null;
      const log = await runGit(
        root,
        ['log', `--max-count=${Math.min(Math.max(limit, 1), 50)}`, '--format=%H%x1f%s', `${from}..HEAD`],
        { timeoutMs: 15_000 },
      );
      const commits =
        log.code === 0
          ? log.stdout
              .split('\n')
              .filter(Boolean)
              .map((l) => {
                const [sha = '', subject = ''] = l.split('\x1f');
                return { sha, subject: subject.slice(0, 200) };
              })
          : [];
      return { commits, total };
    },
  };
}
