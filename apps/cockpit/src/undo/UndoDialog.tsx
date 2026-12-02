/**
 * ------------------------------------------------------------------
 *  Title    |  The undo choice: files changed since, and the project's git
 *  Ref      |  spec LB5 (UI: "changed since" choice)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Before an undo overwrites a file that the person (or
 *           |  another run) changed after the run, list it and let the
 *           |  person choose, file by file: keep mine (the default) or
 *           |  take the undo. When the run also moved the project's own
 *           |  git (a commit, a new branch), say what Undo would put
 *           |  back and let the person leave it.
 *  How      |  The plan Core made with `preview: true` is the whole
 *           |  list; nothing here asks Core anything. Confirm sends the
 *           |  choices and the git answer back with the same request.
 *           |  Close, or the leave button, changes nothing.
 *  Note     |  A pushed commit is named as not undone; nothing here
 *           |  offers to move it.
 * ------------------------------------------------------------------
 */

import { Button, Checkbox, Dialog, Segmented } from '@nvx/aperture';
import type { UndoOutcome } from '@nvx/contracts';
import { useState } from 'react';
import { conflictsOf, type UndoChoices } from '../lib/undo';

const CAUSE: Record<'outside' | 'run' | 'later', string> = {
  outside: 'You changed it after the run',
  run: 'Another run changed it',
  later: 'A later step changed it',
};

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function UndoDialog({
  plan,
  what,
  busy = false,
  onClose,
  onConfirm,
}: {
  plan: UndoOutcome;
  /** "this run", "this step", "everything since this message". */
  what: string;
  busy?: boolean;
  onClose: () => void;
  onConfirm: (choices: UndoChoices, refs: boolean) => void;
}) {
  const conflicts = conflictsOf(plan);
  const [choices, setChoices] = useState<UndoChoices>({});
  const [refs, setRefs] = useState(true);
  const refChanges = plan.refs?.changes ?? [];
  const clean = plan.files.filter((f) => !f.conflict);
  const putBack = clean.filter((f) => f.action === 'put_back').length;
  const removed = clean.filter((f) => f.action === 'remove').length;
  const taken = conflicts.filter((f) => choices[f.path] === 'take').length;

  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      size="md"
      title={conflicts.length ? 'Some files changed since' : "Put the project's git back?"}
      description={
        conflicts.length
          ? 'These files were changed after the run. They stay as you left them unless you choose to take the undo.'
          : `Undoing ${what} also moves the project's own git. The files go back first.`
      }
      footer={
        <>
          <Button type="button" variant="quiet" onClick={onClose} disabled={busy}>
            Leave everything as it is
          </Button>
          <Button
            type="button"
            variant="primary"
            busy={busy}
            onClick={() => onConfirm(choices, refs && refChanges.length > 0)}
          >
            {`Undo ${what}`}
          </Button>
        </>
      }
    >
      <div className="undo-dialog">
        {conflicts.length ? (
          <ul className="undo-dialog__files" aria-label="Files changed since">
            {conflicts.map((f) => (
              <li key={`${f.folder_id}:${f.path}`} className="undo-dialog__file">
                <span className="undo-dialog__path" data-mono title={f.path}>
                  {f.path}
                </span>
                <span className="mute undo-dialog__why" data-text="meta">
                  {CAUSE[f.conflict?.cause ?? 'outside']}
                </span>
                <Segmented<'keep' | 'take'>
                  label={`What to do with ${f.path}`}
                  size="sm"
                  value={choices[f.path] ?? 'keep'}
                  onChange={(v) => setChoices((c) => ({ ...c, [f.path]: v }))}
                  options={[
                    { value: 'keep', label: 'Keep mine' },
                    { value: 'take', label: 'Take the undo' },
                  ]}
                />
              </li>
            ))}
          </ul>
        ) : null}
        <p className="mute undo-dialog__sum" data-text="meta" data-num>
          {putBack + removed + taken === 0
            ? 'No other files need to change.'
            : `${plural(putBack + taken, 'file')} put back${removed ? `, ${plural(removed, 'file')} removed` : ''}.`}
        </p>
        {refChanges.length || plan.refs?.not_undone.length || plan.refs?.blocked ? (
          <section className="undo-dialog__git" aria-label="The project's git">
            <h3 className="undo-dialog__h">The project's git</h3>
            <ul className="undo-dialog__refs">
              {refChanges.map((c) => (
                <li key={`${c.kind}:${c.name}`}>
                  {c.kind === 'moved'
                    ? `${c.name} goes back ${plural(c.commits ?? 0, 'commit')} to ${(c.to ?? '').slice(0, 7)}`
                    : c.kind === 'created'
                      ? `The branch ${c.name} is removed`
                      : c.kind === 'deleted'
                        ? `The branch ${c.name} comes back at ${(c.to ?? '').slice(0, 7)}`
                        : `HEAD goes back to ${c.name}`}
                </li>
              ))}
              {plan.refs?.not_undone.map((w) => (
                <li key={w} className="mute">
                  Not undone: {w}
                </li>
              ))}
            </ul>
            {plan.refs?.blocked ? <p className="mute">{plan.refs.blocked}</p> : null}
            {refChanges.length && !plan.refs?.blocked ? (
              <Checkbox checked={refs} onChange={setRefs} label="Put these back too">
                Put these back too
              </Checkbox>
            ) : null}
          </section>
        ) : null}
      </div>
    </Dialog>
  );
}
