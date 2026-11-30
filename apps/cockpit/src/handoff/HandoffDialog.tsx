/**
 * ------------------------------------------------------------------
 *  Title    |  Handoffs: write one, read one, start from one
 *  Ref      |  ROADMAP.md CC5
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The thread menu's "Write a handoff": a small dialog
 *           |  that writes a pack from the thread (or from the goal
 *           |  and next step you type), lists the packs the thread
 *           |  has with who wrote each and when, and starts a new
 *           |  thread or a Claude Code session from one.
 *  How      |  A pack's words are behind "Read it", not on show. The
 *           |  repository's state shows only when it moved on, with
 *           |  the commits listed before anything is loaded; loading
 *           |  one asks again with "Load it anyway". A thread that
 *           |  keeps its data on this computer cannot start Claude
 *           |  Code from its pack, and says why, before anything is
 *           |  sent. A refusal is shown in Core's own words.
 *  Note     |  Quiet by default (QU1): no always-on counters; the
 *           |  masked-secrets line appears only when something was
 *           |  masked. Violet only for the primary action.
 * ------------------------------------------------------------------
 */

import { Button, Dialog, Input } from '@nvx/aperture';
import type { HandoffPackView } from '@nvx/contracts';
import { useId, useState } from 'react';
import { sendClaudeCode } from '../claudecode/live';
import { createClaudeCodeThread } from '../claudecode/NewThread';
import { useLayer } from '../keys/dispatch';
import { useProjectFolder } from '../lib/projectFolder';
import { Icon } from '../ui/Icon';
import { LoadFailed } from '../ui/LoadFailed';
import { Skeleton } from '../ui/primitives';
import {
  commitsOf,
  loadHandoff,
  packLines,
  removeHandoff,
  staleWords,
  useHandoffPacks,
  writeHandoff,
  writtenWords,
} from './api';
import '../styles/handoff.css';

type Target = 'thread' | 'claude_code';

/** A load that stopped and needs the person: the repository moved on, or the need-to-know check asked. */
interface Asking {
  packId: string;
  target: Target;
  kind: 'stale' | 'ntk';
  title: string;
  hint: string;
  commits: { sha: string; subject: string }[];
}

function Row({
  view,
  asking,
  busy,
  canStartClaude,
  onLoad,
  onDelete,
  onCancel,
}: {
  view: HandoffPackView;
  asking: Asking | null;
  busy: boolean;
  canStartClaude: boolean;
  onLoad: (target: Target, more?: { acknowledge_stale?: boolean; send_anyway?: boolean }) => void;
  onDelete: () => void;
  onCancel: () => void;
}) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const { pack, stale } = view;
  const moved = staleWords(stale);
  const claudeBlocked = pack.private
    ? 'This thread keeps its data on this computer, so its handoff cannot go to Claude Code.'
    : canStartClaude
      ? null
      : "Claude Code works in a folder. Choose this notebook's project folder first.";
  return (
    <li className="handoff__row" data-private={pack.private || undefined}>
      <div className="handoff__head">
        <span className="handoff__when" data-text="meta">
          {writtenWords(pack)}
        </span>
        <Button
          type="button"
          variant="link-quiet"
          aria-expanded={open}
          aria-controls={`${id}-words`}
          onClick={() => setOpen((o) => !o)}
        >
          {open ? 'Hide it' : 'Read it'}
        </Button>
      </div>
      <p className="handoff__goal" dir="auto">
        {pack.body.goal}
      </p>
      {moved ? (
        <p className="handoff__warn" role="status" data-state="moved">
          <Icon name="info" size={12} /> {moved}
        </p>
      ) : null}
      {pack.redacted > 0 ? (
        <p className="handoff__note" data-text="meta">
          {pack.redacted} {pack.redacted === 1 ? 'line' : 'lines'} had secrets masked.
        </p>
      ) : null}
      {pack.private ? (
        <p className="handoff__note" data-text="meta">
          It stays on this computer.
        </p>
      ) : null}
      {open ? (
        <dl id={`${id}-words`} className="handoff__words">
          {packLines(pack)
            .filter((l) => l.label !== 'Goal')
            .map((l) => (
              <div key={l.label}>
                <dt>{l.label}</dt>
                {l.items.map((t, i) => (
                  // biome-ignore lint/suspicious/noArrayIndexKey: a pack's lines are fixed text, never reordered
                  <dd key={i} dir="auto">
                    {t}
                  </dd>
                ))}
              </div>
            ))}
        </dl>
      ) : null}
      {asking ? (
        <div className="handoff__ask" role="group" aria-label={asking.title}>
          <p className="handoff__ask-title">{asking.title}</p>
          <p className="handoff__note">{asking.hint}</p>
          {asking.commits.length ? (
            <ul className="handoff__commits">
              {asking.commits.map((c) => (
                <li key={c.sha}>
                  <code>{c.sha.slice(0, 8)}</code> <span dir="auto">{c.subject}</span>
                </li>
              ))}
            </ul>
          ) : null}
          <div className="handoff__acts">
            <Button
              type="button"
              variant="primary"
              disabled={busy}
              onClick={() =>
                onLoad(
                  asking.target,
                  asking.kind === 'stale' ? { acknowledge_stale: true } : { send_anyway: true },
                )
              }
            >
              {asking.kind === 'stale' ? 'Load it anyway' : 'Hand it over anyway'}
            </Button>
            <Button type="button" variant="link-quiet" onClick={onCancel}>
              Not now
            </Button>
          </div>
        </div>
      ) : (
        <div className="handoff__acts">
          <Button type="button" disabled={busy} onClick={() => onLoad('thread')}>
            New thread from this
          </Button>
          <Button
            type="button"
            disabled={busy || !!claudeBlocked}
            title={claudeBlocked ?? undefined}
            aria-disabled={busy || !!claudeBlocked}
            onClick={() => !claudeBlocked && onLoad('claude_code')}
          >
            Use in Claude Code
          </Button>
          <Button type="button" variant="link-quiet" disabled={busy} onClick={onDelete}>
            Delete
          </Button>
        </div>
      )}
    </li>
  );
}

export function HandoffDialog({
  threadId,
  title,
  notebookId,
  onClose,
}: {
  threadId: string;
  title: string;
  notebookId: string | null;
  onClose: () => void;
}) {
  useLayer(true);
  const list = useHandoffPacks(threadId);
  const folder = useProjectFolder(notebookId);
  const cwd = folder.data?.folder?.state === 'ready' ? folder.data.folder.path : null;
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<{ title: string; hint: string } | null>(null);
  const [asking, setAsking] = useState<Asking | null>(null);
  const [own, setOwn] = useState(false);
  const [goal, setGoal] = useState('');
  const [next, setNext] = useState('');
  const field = useId();

  const fail = (r: { title: string; hint: string }) => setProblem({ title: r.title, hint: r.hint });

  async function write(req: Parameters<typeof writeHandoff>[1]) {
    setBusy(true);
    setProblem(null);
    const r = await writeHandoff(threadId, req);
    setBusy(false);
    if (!r.ok) return fail(r);
    if (req?.how === 'person') {
      setOwn(false);
      setGoal('');
      setNext('');
    }
  }

  async function load(
    packId: string,
    target: Target,
    more: { acknowledge_stale?: boolean; send_anyway?: boolean } = {},
  ) {
    setBusy(true);
    setProblem(null);
    const r = await loadHandoff(packId, { target, ...more });
    if (!r.ok) {
      setBusy(false);
      if (r.code === 'handoff.repo_moved' || r.code === 'ntk.ask') {
        setAsking({
          packId,
          target,
          kind: r.code === 'ntk.ask' ? 'ntk' : 'stale',
          title: r.title,
          hint: r.hint,
          commits: commitsOf(r.context),
        });
        return;
      }
      return fail(r);
    }
    setAsking(null);
    if (target === 'thread') {
      setBusy(false);
      onClose();
      void import('../router').then(({ router }) =>
        router.navigate({ to: '/t/$threadId', params: { threadId: r.value.thread_id as string } }),
      );
      return;
    }
    // Claude Code: a new session in the notebook's project folder; the pack goes before its first prompt.
    if (!cwd) {
      setBusy(false);
      return fail({
        title: 'Claude Code needs a folder',
        hint: "Choose this notebook's project folder, then try again. Nothing was sent.",
      });
    }
    let made: string;
    try {
      made = (await createClaudeCodeThread(cwd, notebookId)).thread_id;
    } catch {
      setBusy(false);
      return fail({
        title: "Claude Code couldn't start in the project folder",
        hint: 'Check that Claude Code is installed and signed in under Settings > Models.',
      });
    }
    const sent = await sendClaudeCode({
      threadId: made,
      parentId: null,
      text: 'Carry on from the handoff above. Start with the next step.',
      handoffPackId: packId,
    });
    setBusy(false);
    if (!sent) return;
    onClose();
    void import('../router').then(({ router }) =>
      router.navigate({ to: '/t/$threadId', params: { threadId: made } }),
    );
  }

  const packs = list.data?.packs ?? [];
  return (
    <Dialog.Root open onOpenChange={(o) => !o && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay />
        <Dialog.Content className="handoff" aria-describedby={`${field}-lede`} data-tour="handoff-dialog">
          <Dialog.Title>Handoffs for {title}</Dialog.Title>
          <p id={`${field}-lede`} className="ap-dialog__lede">
            A handoff is a short, dated note of where the work stands: the goal, what was decided, what is
            open and the next step. A new thread or Claude Code can start from it. It is a record, not an
            instruction, and it grants nothing.
          </p>
          <div className="handoff__write">
            <Button
              type="button"
              variant="primary"
              disabled={busy}
              onClick={() => void write({ how: 'auto' })}
            >
              Write a handoff
            </Button>
            <Button type="button" variant="link-quiet" aria-expanded={own} onClick={() => setOwn((o) => !o)}>
              Write it myself
            </Button>
          </div>
          {own ? (
            <form
              className="handoff__own"
              onSubmit={(e) => {
                e.preventDefault();
                if (!goal.trim() || busy) return;
                void write({
                  how: 'person',
                  fields: { goal: goal.trim(), ...(next.trim() && { next_step: next.trim() }) },
                });
              }}
            >
              <label className="field" htmlFor={`${field}-goal`}>
                <span className="field__label">Goal</span>
                <Input
                  id={`${field}-goal`}
                  value={goal}
                  onChange={(e) => setGoal(e.target.value)}
                  maxLength={600}
                />
              </label>
              <label className="field" htmlFor={`${field}-next`}>
                <span className="field__label">Next step</span>
                <Input
                  id={`${field}-next`}
                  value={next}
                  onChange={(e) => setNext(e.target.value)}
                  maxLength={400}
                />
              </label>
              <Button type="submit" variant="primary" disabled={!goal.trim() || busy}>
                Save this handoff
              </Button>
            </form>
          ) : null}
          {problem ? (
            <p className="handoff__problem" role="alert">
              <strong>{problem.title}</strong> {problem.hint}
            </p>
          ) : null}
          {list.isPending ? (
            <Skeleton lines={3} label="Loading handoffs" />
          ) : list.isError && !list.data ? (
            <LoadFailed compact error={list.error} what="Handoffs" onRetry={() => list.refetch()} />
          ) : packs.length ? (
            <ul className="handoff__list">
              {packs.map((v) => (
                <Row
                  key={v.pack.id}
                  view={v}
                  asking={asking?.packId === v.pack.id ? asking : null}
                  busy={busy}
                  canStartClaude={!!cwd}
                  onLoad={(target, more) => void load(v.pack.id, target, more)}
                  onDelete={() => void removeHandoff(threadId, v.pack.id)}
                  onCancel={() => setAsking(null)}
                />
              ))}
            </ul>
          ) : (
            <p className="handoff__empty" data-text="meta">
              No handoffs yet. One is also written by itself when a to-do is closed and nothing is running.
            </p>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
