/**
 * ------------------------------------------------------------------
 *  Title    |  A note changed while you were writing
 *  Ref      |  NB3
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Core refused a save because the note has newer text.
 *           |  This shows your words and the newer ones as one merge:
 *           |  what only one side changed is already in, and where
 *           |  both changed the same lines you choose the newer text,
 *           |  yours, or both. Nothing is written until you save, and
 *           |  the save is made against the newer note.
 *  How      |  lib/noteMerge.ts does the merge by lines. Each part
 *           |  that needs a choice is a small group of three radio
 *           |  buttons; the default keeps both, so doing nothing
 *           |  loses nothing. The merged text is under a closed
 *           |  "Merged text" row for a last look. Loaded on demand
 *           |  (NotesPanel), because most notes never conflict.
 * ------------------------------------------------------------------
 */

import { Button } from '@nvx/aperture';
import { useEffect, useMemo, useRef, useState } from 'react';
import { relative } from '../lib/format';
import { type Choice, conflictsOf, mergeLines, mergeTitle, resolve, tally } from '../lib/noteMerge';
import type { MergeInput } from './useNoteEditor';

const lines = (n: number) => `${n} ${n === 1 ? 'line' : 'lines'}`;

function Pick({
  name,
  value,
  onChange,
  mine,
  theirs,
}: {
  name: string;
  value: Choice;
  onChange: (c: Choice) => void;
  mine: string;
  theirs: string;
}) {
  const opt = (c: Choice, tag: string, text: string | null) => (
    <label className="note-merge__opt" data-picked={value === c || undefined}>
      <input type="radio" name={name} checked={value === c} onChange={() => onChange(c)} />
      <span className="note-merge__tag">{tag}</span>
      {text === null ? null : <pre className="note-merge__text">{text || '(empty)'}</pre>}
    </label>
  );
  return (
    <div className="note-merge__opts">
      {opt('theirs', 'Newer text', theirs)}
      {opt('mine', 'Your text', mine)}
      {opt('both', 'Keep both, newer first', null)}
    </div>
  );
}

export function NoteMerge({
  input,
  saving,
  failed,
  onSave,
  onKeepNewer,
}: {
  input: MergeInput;
  /** The merged text is being saved. */
  saving: boolean;
  /** The last try to save it did not reach Core: the choices are kept. */
  failed: string | null;
  onSave: (merged: { title: string; content: string }) => void;
  onKeepNewer: () => void;
}) {
  const { mine, base, theirs } = input;
  const hunks = useMemo(
    () => mergeLines(base.content, mine.body, theirs.content_md),
    [base.content, mine.body, theirs.content_md],
  );
  const conflicts = useMemo(() => conflictsOf(hunks), [hunks]);
  const done = useMemo(() => tally(hunks), [hunks]);
  const title = useMemo(
    () => mergeTitle(base.title, mine.title, theirs.title),
    [base.title, mine.title, theirs.title],
  );
  const [choices, setChoices] = useState<Record<number, Choice>>({});
  const [showMerged, setShowMerged] = useState(false);
  const [titleFrom, setTitleFrom] = useState<'theirs' | 'mine'>('theirs');
  const merged = resolve(hunks, choices);
  const mergedTitle = title.conflict ? (titleFrom === 'mine' ? mine.title : theirs.title) : title.title;

  // The merge takes the eye when it appears, so the way out of a refused save is where you are looking.
  const root = useRef<HTMLElement>(null);
  useEffect(() => root.current?.focus({ preventScroll: true }), []);

  const needs = conflicts.length + (title.conflict ? 1 : 0);
  return (
    <section
      className="note-merge"
      ref={root}
      tabIndex={-1}
      aria-labelledby="note-merge-title"
      data-state={needs ? 'choose' : 'fits'}
    >
      <header className="note-merge__head">
        <h3 id="note-merge-title" className="note-merge__title" role="alert">
          This note changed while you were writing
        </h3>
        <p className="mute">
          A newer version was saved {relative(theirs.updated_at)}. Nothing was overwritten, and your words are
          kept here.
        </p>
      </header>

      <p className="note-merge__sum">
        {needs === 0
          ? 'Your changes and the newer text fit together.'
          : `${needs} ${needs === 1 ? 'part needs' : 'parts need'} a choice. The default keeps both.`}
        {done.mine + done.theirs > 0 ? (
          <span className="mute">
            {' '}
            Already merged:{' '}
            {[
              done.mine ? `${lines(done.mine)} of yours` : '',
              done.theirs ? `${lines(done.theirs)} of the newer text` : '',
            ]
              .filter(Boolean)
              .join(' and ')}
            .
          </span>
        ) : null}
      </p>

      {title.conflict ? (
        <fieldset className="note-merge__hunk">
          <legend data-text="meta">Both of you changed the title</legend>
          <div className="note-merge__opts">
            {(['theirs', 'mine'] as const).map((c) => (
              <label key={c} className="note-merge__opt" data-picked={titleFrom === c || undefined}>
                <input
                  type="radio"
                  name="note-merge-title"
                  checked={titleFrom === c}
                  onChange={() => setTitleFrom(c)}
                />
                <span className="note-merge__tag">{c === 'theirs' ? 'Newer title' : 'Your title'}</span>
                <pre className="note-merge__text">{c === 'theirs' ? theirs.title : mine.title}</pre>
              </label>
            ))}
          </div>
        </fieldset>
      ) : null}

      {conflicts.map((c, k) => (
        <fieldset key={c.at} className="note-merge__hunk">
          <legend data-text="meta">
            {conflicts.length > 1 ? `Part ${k + 1} of ${conflicts.length}: ` : ''}both of you changed this
          </legend>
          <Pick
            name={`note-merge-${c.at}`}
            value={choices[c.at] ?? 'both'}
            onChange={(pick) => setChoices((cur) => ({ ...cur, [c.at]: pick }))}
            mine={c.mine.join('\n')}
            theirs={c.theirs.join('\n')}
          />
        </fieldset>
      ))}

      <details className="note-merge__result" onToggle={(e) => setShowMerged(e.currentTarget.open)}>
        <summary>Merged text</summary>
        {showMerged ? <pre className="note-merge__text">{merged || '(empty)'}</pre> : null}
      </details>

      {failed ? (
        <p className="note-merge__fail" role="status">
          {failed} Your choices are kept.
        </p>
      ) : null}

      <footer className="note-merge__foot">
        <Button
          type="button"
          variant="primary"
          size="sm"
          disabled={saving}
          onClick={() => onSave({ title: mergedTitle, content: merged })}
        >
          {saving ? 'Saving' : 'Save merged note'}
        </Button>
        <Button type="button" size="sm" disabled={saving} onClick={onKeepNewer}>
          Use the newer text
        </Button>
      </footer>
    </section>
  );
}
