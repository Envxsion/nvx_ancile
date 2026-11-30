/**
 * ------------------------------------------------------------------
 *  Title    |  Recent commits, who made them, and Undo
 *  Ref      |  DESIGN.md §17 · RP1a items 3 and 7 · docs/repos.md
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The last commits on the branch. A commit an agent made
 *           |  carries a small mark naming it (run and model on hover),
 *           |  read from the commit's Ancile trailers and the run's
 *           |  record. A person's own commits show nothing extra. The
 *           |  top commit, while it is not pushed, offers Undo: its
 *           |  changes stay in the folder and its message goes back to
 *           |  the commit box.
 *  How      |  Core answers whether Undo is allowed (GET
 *           |  /repos/:id/undo-commit) and says why not on hover; this
 *           |  never decides that itself.
 * ------------------------------------------------------------------
 */

import { IconButton } from '@nvx/aperture';
import type { Authorship } from '@nvx/contracts';
import { relative } from '../lib/format';
import { notify } from '../state/notify';
import { Icon } from '../ui/Icon';
import { useRepoLog, useUndoInfo } from './data';
import { useCommitDraft } from './draft';
import type { Run } from './run';

/** The mark for a commit an agent, an automation or NVX Ancile itself made; null for a person's own. */
export function madeBy(a: Authorship | null | undefined): { label: string; title: string } | null {
  if (!a || a.author === 'person') return null;
  const [label, who] = a.author.startsWith('agent:')
    ? (['Agent', 'An agent'] as const)
    : a.author.startsWith('automation:')
      ? (['Automation', 'An automation'] as const)
      : (['NVX Ancile', 'NVX Ancile'] as const);
  const parts = [`${who} made this commit.`];
  if (a.run) parts.push(`Run ${a.run}.`);
  if (a.model) parts.push(`Model ${a.model}.`);
  return { label, title: parts.join(' ') };
}

export function CommitLog({ repoId, run, busy }: { repoId: string; run: Run; busy: string | null }) {
  const log = useRepoLog(repoId);
  const undo = useUndoInfo(repoId);
  const [, setDraft] = useCommitDraft(repoId);
  const items = (log.data ?? []).slice(0, 8);
  if (!items.length) return null;

  const undoTop = async (subject: string) => {
    const r = await run('Undoing the commit', { op: 'undo_commit' });
    if (!r?.undone) return;
    setDraft(r.undone.message);
    notify({
      level: 'success',
      title: `Undid "${subject}"`,
      body: 'Its changes are back in the folder and its message is in the commit box.',
    });
  };

  return (
    <section className="repo__section">
      <h3 className="repo__h">Recent commits</h3>
      <ul className="repo__log">
        {items.map((c, i) => {
          const by = madeBy(c.authorship);
          const top = i === 0 && undo.data?.available;
          return (
            <li key={c.sha}>
              <code data-text="meta">{c.short}</code>
              <span className="repo__subject" title={c.subject}>
                {c.subject}
              </span>
              <span className="repo__log-end">
                {by ? (
                  <span className="repo__by" title={by.title} data-text="meta">
                    {by.label}
                  </span>
                ) : null}
                <span className="mute" data-num>
                  {relative(c.at)}
                </span>
                {top ? (
                  <IconButton
                    type="button"
                    size="xs"
                    className="repo__undo"
                    label={`Undo "${c.subject}"`}
                    tip={false}
                    title="Undo this commit. Its changes stay in the folder."
                    disabled={!!busy}
                    onClick={() => void undoTop(c.subject)}
                  >
                    <Icon name="undo" size={13} />
                  </IconButton>
                ) : null}
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
