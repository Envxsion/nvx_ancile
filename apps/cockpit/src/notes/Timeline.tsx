/**
 * ------------------------------------------------------------------
 *  Title    |  A note's timeline
 *  Ref      |  NK2a · DESIGN.md Notes (history, restore)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Every change to the note, newest first, with who made
 *           |  it (you, an agent and the run it was, or another
 *           |  program). Read the note as it was at any point, put
 *           |  it back there, or take back one change. For an
 *           |  agent's change, see everything its run did across
 *           |  your notes.
 *  How      |  The list is the note's git history, read by Core.
 *           |  Restore writes the old words back as a new entry, so
 *           |  nothing is rewritten and a restore can itself be
 *           |  restored; it asks once before it does. Taking back
 *           |  one change keeps what came after it where the lines
 *           |  do not overlap, and says so when they do.
 *  Note     |  Quiet by default: a row is one line (who, what,
 *           |  when); its actions show when you open it.
 * ------------------------------------------------------------------
 */

import { Button } from '@nvx/aperture';
import type { Note, NoteHistoryEntry } from '@nvx/contracts';
import { useState } from 'react';
import { relative } from '../lib/format';
import { restoreVersion, undoChange, useNoteHistory, useNoteVersion, useRunActivity } from './api';

type Target = Pick<Note, 'id' | 'notebook_id'>;

const agentRun = (e: NoteHistoryEntry) => (e.actor.kind === 'agent' ? e.actor.run_id : null);

/** Everything one run did to notes. */
export function RunActivity({ runId }: { runId: string }) {
  const q = useRunActivity(runId);
  if (q.isError && !q.data)
    return (
      <p className="mute" data-text="meta">
        This run's changes could not be read just now.
      </p>
    );
  if (q.isPending)
    return (
      <p className="mute" data-text="meta">
        Reading what this run did
      </p>
    );
  const a = q.data;
  if (!a)
    return (
      <p className="mute" data-text="meta">
        Nothing is recorded for this run.
      </p>
    );
  const n = a.changes.length + a.suggestions.length + a.comments.length;
  if (!n)
    return (
      <p className="mute" data-text="meta">
        This run did not change any notes.
      </p>
    );
  return (
    <ul className="nr-activity" aria-label="What this run did to notes">
      {a.changes.map((c) => (
        <li key={`${c.version}-${c.note_id}`}>
          <span>{c.title ?? 'A deleted note'}</span>
          <span className="mute" data-text="meta">
            {c.summary.toLowerCase()} {relative(c.at)}
          </span>
        </li>
      ))}
      {a.suggestions.map((s) => (
        <li key={s.id}>
          <span>{s.title ?? 'A deleted note'}</span>
          <span className="mute" data-text="meta">
            suggested a change{s.state === 'pending' ? '' : `, ${s.state}`}
          </span>
        </li>
      ))}
      {a.comments.map((c) => (
        <li key={c.id}>
          <span>{c.title ?? 'A deleted note'}</span>
          <span className="mute" data-text="meta">
            left a comment
          </span>
        </li>
      ))}
    </ul>
  );
}

function Entry({
  note,
  entry,
  current,
}: {
  note: Target;
  entry: NoteHistoryEntry;
  /** The newest entry is the note as it is now: there is nothing to restore. */
  current: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [look, setLook] = useState(false);
  const [sure, setSure] = useState(false);
  const [busy, setBusy] = useState(false);
  const [run, setRun] = useState(false);
  const version = useNoteVersion(note.id, look ? entry.version : null);
  const runId = agentRun(entry);
  const act = async (f: () => Promise<boolean>) => {
    setBusy(true);
    const ok = await f();
    setBusy(false);
    if (ok) {
      setSure(false);
      setOpen(false);
    }
  };
  return (
    <li className="nr-entry" data-actor={entry.actor.kind} data-open={open || undefined}>
      <button type="button" className="nr-entry__row" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className="nr-entry__what">{entry.summary}</span>
        <span className="nr-entry__when mute" data-text="meta">
          {relative(entry.at)}
        </span>
      </button>
      {open ? (
        <div className="nr-entry__more">
          {look ? (
            version.isPending ? (
              <p className="mute" data-text="meta">
                Reading that version
              </p>
            ) : (
              <pre className="nr-entry__text">{version.data?.text || '(empty)'}</pre>
            )
          ) : null}
          <div className="nr-entry__act">
            <Button type="button" size="xs" variant="quiet" onClick={() => setLook(!look)}>
              {look ? 'Hide this version' : 'See this version'}
            </Button>
            {!current && !sure ? (
              <Button type="button" size="xs" disabled={busy} onClick={() => setSure(true)}>
                Restore this version
              </Button>
            ) : null}
            {sure ? (
              <>
                <Button
                  type="button"
                  size="xs"
                  disabled={busy}
                  onClick={() => void act(() => restoreVersion(note, entry.version))}
                >
                  Restore it now
                </Button>
                <Button type="button" size="xs" variant="quiet" onClick={() => setSure(false)}>
                  Keep the note as it is
                </Button>
              </>
            ) : null}
            {entry.actor.kind === 'agent' && entry.op !== 'create' ? (
              <Button
                type="button"
                size="xs"
                variant="quiet"
                disabled={busy}
                onClick={() => void act(() => undoChange(note, entry.version))}
              >
                Take back this change
              </Button>
            ) : null}
            {runId ? (
              <Button type="button" size="xs" variant="quiet" onClick={() => setRun(!run)}>
                {run ? 'Hide the run' : 'What this run changed'}
              </Button>
            ) : null}
          </div>
          {sure ? (
            <p className="mute" data-text="meta">
              The note goes back to this version as a new entry. The text you have now stays in the timeline.
            </p>
          ) : null}
          {run && runId ? <RunActivity runId={runId} /> : null}
        </div>
      ) : null}
    </li>
  );
}

export function Timeline({ note }: { note: Target }) {
  const q = useNoteHistory(note.id);
  if (q.isPending)
    return (
      <p className="mute" data-text="meta">
        Reading the history
      </p>
    );
  if (q.isError && !q.data)
    return (
      <p className="nr-fail" role="status">
        <span>The history could not be read. The note itself is fine.</span>
        <Button type="button" size="xs" variant="quiet" onClick={() => void q.refetch()}>
          Try again
        </Button>
      </p>
    );
  const items = q.data ?? [];
  if (!items.length)
    return (
      <p className="mute" data-text="meta">
        No history yet.
      </p>
    );
  return (
    <ol className="nr-timeline" aria-label="History of this note">
      {items.map((e, i) => (
        <Entry key={e.version} note={note} entry={e} current={i === 0} />
      ))}
    </ol>
  );
}
