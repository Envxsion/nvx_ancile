/**
 * ------------------------------------------------------------------
 *  Title    |  Automation output setting
 *  Ref      |  packages/contracts/src/ops.ts (AutomationOutput) · ROADMAP AU1
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Where an automation puts its answer (a new thread each
 *           |  time, one thread every run adds to, or a note in a
 *           |  notebook) and whether to say anything when the answer is
 *           |  the same as last time.
 *  How      |  A segmented choice, the notebook to pick for a note, and
 *           |  one switch. The words under each choice say what happens,
 *           |  including what a deleted target does.
 *  Note     |  QU1: this is a new always-visible group, but only for the
 *           |  kinds that write an answer (ask a model, run a flow), and
 *           |  it replaces the old fixed sentence "in a new thread each
 *           |  time" in the kind's lede.
 *           |  TODO(phase-6): Pro seam.
 * ------------------------------------------------------------------
 */

import { Segmented, Select, Switch } from '@nvx/aperture';
import type { AutomationOutput } from '@nvx/contracts';

type Kind = AutomationOutput['kind'];

const WORDS: Record<Kind, string> = {
  new_thread: 'Each run opens its own thread, so your history keeps every answer.',
  one_thread:
    'Every run adds to one thread, made on the first run. If you delete that thread, the next run starts a new one and says so.',
  notebook_note:
    'Each run files its answer as a note. The run works inside that notebook, so a private notebook keeps its limits. If the notebook is deleted, the next run answers in a new thread and says so.',
};

export function OutputSetting({
  output,
  onOutput,
  onlyIfChanged,
  onOnlyIfChanged,
  notebooks,
}: {
  output: AutomationOutput;
  onOutput: (next: AutomationOutput) => void;
  onlyIfChanged: boolean;
  onOnlyIfChanged: (next: boolean) => void;
  notebooks: { id: string; title: string }[];
}) {
  const pick = (kind: Kind) => {
    if (kind === output.kind) return;
    if (kind === 'new_thread') onOutput({ kind });
    else if (kind === 'one_thread') onOutput({ kind, thread_id: null });
    else onOutput({ kind, notebook_id: notebooks[0]?.id ?? '' });
  };
  return (
    <fieldset className="field out-set">
      <legend>Where the answer goes</legend>
      <div className="sched__modes">
        <Segmented
          size="sm"
          label="Where the answer goes"
          value={output.kind}
          onChange={pick}
          options={[
            { value: 'new_thread', label: 'New threads' },
            { value: 'one_thread', label: 'One thread' },
            { value: 'notebook_note', label: 'A note' },
          ]}
        />
      </div>
      {output.kind === 'notebook_note' ? (
        <label className="field">
          <span>Notebook</span>
          <Select
            size="sm"
            value={output.notebook_id}
            onChange={(e) => onOutput({ kind: 'notebook_note', notebook_id: e.target.value })}
          >
            {notebooks.length === 0 ? <option value="">No notebooks yet</option> : null}
            {notebooks.map((n) => (
              <option key={n.id} value={n.id}>
                {n.title}
              </option>
            ))}
          </Select>
        </label>
      ) : null}
      <span className="field__hint">{WORDS[output.kind]}</span>
      <div className="auto-opt auto-opt--switch">
        <div className="auto-opt__text">
          <span>Only tell me if it changed</span>
          <span className="field__hint">
            A run whose answer matches the last one adds nothing and says so on its card.
          </span>
        </div>
        <Switch checked={onlyIfChanged} onChange={onOnlyIfChanged} label="Only tell me if it changed" />
      </div>
    </fieldset>
  );
}

/** What stops the output being saved, or null. */
export function outputBlocker(output: AutomationOutput): string | null {
  if (output.kind === 'notebook_note' && !output.notebook_id) return 'Pick the notebook for the note.';
  return null;
}
