/**
 * ------------------------------------------------------------------
 *  Title    |  Reviewing suggested changes to a note
 *  Ref      |  NK2a · DESIGN.md Notes (tracked changes)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  An agent's edits to your note wait here until you
 *           |  decide. The note is shown with each suggestion in
 *           |  place as a tracked change: the old words struck with a
 *           |  dashed line, the new ones beside them, in information
 *           |  blue (never violet, gold or saffron). Open one to
 *           |  accept or reject it, or take everything one run
 *           |  suggested at once.
 *  How      |  Suggestions whose words are still in the note sit
 *           |  inline (notes/layOver.ts decides which). A suggestion
 *           |  made against an older version is merged by Core when
 *           |  it fits, and shown side by side when both changed the
 *           |  same lines; you put the two together and accept the
 *           |  result. The note's own text is read-only here: "Edit
 *           |  text" goes back to writing.
 *  Note     |  Quiet by default: nothing is drawn for a note with no
 *           |  suggestions. Accepting is always a click of yours; no
 *           |  timer and no model accepts anything.
 * ------------------------------------------------------------------
 */

import { Button } from '@nvx/aperture';
import type { MergeChoice, Note, NoteSuggestionView } from '@nvx/contracts';
import { useMemo, useState } from 'react';
import { relative } from '../lib/format';
import { decideRun, decideSuggestion } from './api';
import { byRun, conflictParts, layOver, putTogether, waitingLine, whoIs } from './layOver';

type Target = Pick<Note, 'id' | 'notebook_id' | 'revision'>;

const words = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** The two buttons that decide one suggestion. */
function Decide({
  onAccept,
  onReject,
  busy,
  what = 'change',
}: {
  onAccept: () => void;
  onReject: () => void;
  busy: boolean;
  what?: string;
}) {
  return (
    <span className="nr-decide">
      <Button type="button" size="xs" disabled={busy} onClick={onAccept}>
        Accept {what}
      </Button>
      <Button type="button" size="xs" variant="quiet" disabled={busy} onClick={onReject}>
        Reject {what}
      </Button>
    </span>
  );
}

/** One suggestion in the text: old words struck, new words beside them; open it to decide. */
function Tracked({
  view,
  old,
  next,
  open,
  onOpen,
  busy,
  decide,
}: {
  view: NoteSuggestionView;
  old: string;
  next: string;
  open: boolean;
  onOpen: () => void;
  busy: boolean;
  decide: (accept: boolean) => void;
}) {
  const s = view.suggestion;
  return (
    <span className="nr-change" data-open={open || undefined}>
      <button
        type="button"
        className="nr-change__tag hit-area"
        aria-expanded={open}
        aria-label={`Suggested change from ${whoIs(s.author)}: ${old} becomes ${next || 'nothing'}`}
        onClick={onOpen}
      >
        <del className="nr-old">{old}</del>
        {next ? <ins className="nr-new">{next}</ins> : null}
      </button>
      {open ? (
        <span className="nr-change__act">
          <span className="nr-change__who" data-text="meta">
            {whoIs(s.author)}
            {s.reason ? `: ${s.reason}` : ''}
          </span>
          <Decide busy={busy} onAccept={() => decide(true)} onReject={() => decide(false)} />
        </span>
      ) : null}
    </span>
  );
}

/** A conflict, side by side: the note as it is now beside the suggestion, with a choice for each part. */
export function ConflictView({
  note,
  view,
  busy,
  onDone,
}: {
  note: Target;
  view: NoteSuggestionView;
  busy: boolean;
  onDone: (accepted: boolean) => void;
}) {
  const c = view.conflict;
  const merge = useMemo(() => (c ? conflictParts(c) : null), [c]);
  const [choices, setChoices] = useState<Record<number, MergeChoice>>({});
  const [working, setWorking] = useState(false);
  if (!c || !merge) return null;
  const s = view.suggestion;
  const put = async () => {
    setWorking(true);
    const r = await decideSuggestion(note, s.id, true, {
      text: putTogether(merge.hunks, choices),
      revision: c.revision,
    });
    setWorking(false);
    if (r.ok) onDone(true);
  };
  const pick = (at: number, v: MergeChoice) => setChoices((cur) => ({ ...cur, [at]: v }));
  return (
    <section className="nr-conflict" aria-label={`Suggestion from ${whoIs(s.author)} that conflicts`}>
      <header className="nr-conflict__head">
        <h4 className="nr-conflict__title">
          {whoIs(s.author)} suggested a change to lines you changed since
        </h4>
        <p className="mute">
          Choose what to keep in each part. Nothing is written until you accept the result.
        </p>
      </header>
      {merge.parts.map((p, k) => (
        <fieldset key={p.at} className="nr-conflict__part">
          <legend data-text="meta">
            {merge.parts.length > 1 ? `Part ${k + 1} of ${merge.parts.length}` : 'The part that conflicts'}
          </legend>
          <div className="nr-sides">
            {(['theirs', 'mine'] as const).map((side) => (
              <label
                key={side}
                className="nr-side"
                data-picked={(choices[p.at] ?? 'theirs') === side || undefined}
              >
                <input
                  type="radio"
                  name={`nr-${s.id}-${p.at}`}
                  checked={(choices[p.at] ?? 'theirs') === side}
                  onChange={() => pick(p.at, side)}
                />
                <span className="nr-side__tag">{side === 'theirs' ? 'Your note now' : 'The suggestion'}</span>
                <pre className="nr-side__text">
                  {(side === 'theirs' ? p.theirs : p.mine).join('\n') || '(empty)'}
                </pre>
              </label>
            ))}
          </div>
          <label className="nr-both" data-picked={choices[p.at] === 'both' || undefined}>
            <input
              type="radio"
              name={`nr-${s.id}-${p.at}`}
              checked={choices[p.at] === 'both'}
              onChange={() => pick(p.at, 'both')}
            />
            Keep both, your note first
          </label>
        </fieldset>
      ))}
      <footer className="nr-conflict__foot">
        <Button type="button" size="sm" disabled={busy || working} onClick={() => void put()}>
          {working ? 'Saving' : 'Accept the result'}
        </Button>
        <Button
          type="button"
          size="sm"
          variant="quiet"
          disabled={busy || working}
          onClick={() => void decideSuggestion(note, s.id, false).then((r) => r.ok && onDone(false))}
        >
          Reject the suggestion
        </Button>
      </footer>
    </section>
  );
}

/** A suggestion that is not drawn in the text: a title, a change that fits later text, one that has lost its place. */
function Card({
  note,
  view,
  busy,
  decide,
  onDone,
}: {
  note: Target;
  view: NoteSuggestionView;
  busy: boolean;
  decide: (accept: boolean) => void;
  onDone: (accepted: boolean) => void;
}) {
  const s = view.suggestion;
  if (view.fit === 'conflict') return <ConflictView note={note} view={view} busy={busy} onDone={onDone} />;
  const line =
    s.field === 'title'
      ? view.fit === 'clean'
        ? `${whoIs(s.author)} suggested a new title`
        : 'A suggested title no longer fits'
      : view.fit === 'merged'
        ? `${whoIs(s.author)} suggested a change to an older version. It fits with what you changed since.`
        : view.fit === 'stale'
          ? 'This suggestion has lost its place: its words are no longer in the note, and there is no earlier version to merge from.'
          : s.find === ''
            ? `${whoIs(s.author)} suggested adding this at the end`
            : `${whoIs(s.author)} suggested a change`;
  const stale = view.fit === 'stale';
  return (
    <section className="nr-card" data-fit={view.fit} aria-label="Suggested change">
      <p className="nr-card__line">{line}</p>
      <p className="nr-card__diff">
        {s.find ? <del className="nr-old">{s.find}</del> : null}
        {s.replace ? <ins className="nr-new">{s.replace}</ins> : null}
      </p>
      {s.reason ? <p className="mute nr-card__why">{s.reason}</p> : null}
      <div className="nr-card__foot">
        <span className="mute" data-text="meta">
          {relative(s.created_at)}
        </span>
        {stale ? (
          <Button type="button" size="xs" variant="quiet" disabled={busy} onClick={() => decide(false)}>
            Dismiss it
          </Button>
        ) : (
          <Decide busy={busy} onAccept={() => decide(true)} onReject={() => decide(false)} />
        )}
      </div>
    </section>
  );
}

/**
 * The note with its suggestions in place. `body` is the note's text as Core has it; `onEdit` goes back to writing.
 */
export function NoteReview({
  note,
  body,
  views,
  onEdit,
}: {
  note: Target;
  body: string;
  views: NoteSuggestionView[];
  onEdit: () => void;
}) {
  const laid = useMemo(() => layOver(body, views), [body, views]);
  const runs = useMemo(() => byRun(views).filter((r) => r.views.length > 1), [views]);
  const [open, setOpen] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const decide = async (id: string, accept: boolean) => {
    setBusy(true);
    await decideSuggestion(note, id, accept);
    setBusy(false);
    setOpen(null);
  };
  const decideAll = async (runId: string, accept: boolean) => {
    setBusy(true);
    await decideRun(note, runId, accept);
    setBusy(false);
  };

  return (
    <div className="nr" role="region" aria-label="Suggested changes">
      <div className="nr-bar">
        <span className="nr-bar__count">{waitingLine(views.length)}</span>
        <Button type="button" size="xs" variant="quiet" onClick={onEdit}>
          Edit text
        </Button>
      </div>
      {runs.map((r) => (
        <div key={r.runId} className="nr-run">
          <span>
            {words(r.views.length, 'change', 'changes')} from{' '}
            {whoIs(r.views[0]?.suggestion.author ?? { kind: 'person' })}
            {' in one run'}
          </span>
          <span className="nr-decide">
            <Button type="button" size="xs" disabled={busy} onClick={() => void decideAll(r.runId, true)}>
              Accept all {r.views.length}
            </Button>
            <Button
              type="button"
              size="xs"
              variant="quiet"
              disabled={busy}
              onClick={() => void decideAll(r.runId, false)}
            >
              Reject all {r.views.length}
            </Button>
          </span>
        </div>
      ))}
      {laid.cards.map((v) => (
        <Card
          key={v.suggestion.id}
          note={note}
          view={v}
          busy={busy}
          decide={(a) => void decide(v.suggestion.id, a)}
          onDone={() => setOpen(null)}
        />
      ))}
      <div className="nr-text" data-text="body">
        {laid.segments.map((seg, i) =>
          seg.kind === 'text' ? (
            // biome-ignore lint/suspicious/noArrayIndexKey: the runs are positional and never reorder
            <span key={`t${i}`}>{seg.text}</span>
          ) : (
            <Tracked
              key={seg.view.suggestion.id}
              view={seg.view}
              old={seg.old}
              next={seg.next}
              open={open === seg.view.suggestion.id}
              onOpen={() => setOpen(open === seg.view.suggestion.id ? null : seg.view.suggestion.id)}
              busy={busy}
              decide={(a) => void decide(seg.view.suggestion.id, a)}
            />
          ),
        )}
        {laid.tail.map((v) => (
          <span key={v.suggestion.id} className="nr-tail" data-open={open === v.suggestion.id || undefined}>
            {'\n'}
            <button
              type="button"
              className="nr-change__tag hit-area"
              aria-expanded={open === v.suggestion.id}
              aria-label={`Suggested addition from ${whoIs(v.suggestion.author)}`}
              onClick={() => setOpen(open === v.suggestion.id ? null : v.suggestion.id)}
            >
              <ins className="nr-new">{v.suggestion.replace}</ins>
            </button>
            {open === v.suggestion.id ? (
              <span className="nr-change__act">
                <span className="nr-change__who" data-text="meta">
                  {whoIs(v.suggestion.author)}
                  {v.suggestion.reason ? `: ${v.suggestion.reason}` : ''}
                </span>
                <Decide
                  busy={busy}
                  what="addition"
                  onAccept={() => void decide(v.suggestion.id, true)}
                  onReject={() => void decide(v.suggestion.id, false)}
                />
              </span>
            ) : null}
          </span>
        ))}
      </div>
    </div>
  );
}
