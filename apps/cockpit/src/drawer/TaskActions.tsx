/**
 * ------------------------------------------------------------------
 *  Title    |  Task tab: carry the work on
 *  Ref      |  ROADMAP.md HO2 · spec RL1 (3.8, 6, 7, HO2c) · DESIGN.md
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  What you can do with a record of work: check it against
 *           |  the world and resume a run that was cut off, continue
 *           |  the thread on another model (with critical handover),
 *           |  hand it to Claude Code, or open a thread to ask the
 *           |  agent that did it.
 *  How      |  Under the next step. Resume shows only for a run that
 *           |  is interrupted; it runs the check first and lists every
 *           |  line with what to do (reality wins, nothing is patched).
 *           |  Lines that block stop the resume; lines that ask are
 *           |  read, then "Resume the run" goes on. Continue on another
 *           |  model records the handover and switches the thread's
 *           |  model; with critical handover on the model restates the
 *           |  work with no tools until you confirm here. Hand to
 *           |  Claude Code shows what goes as text before anything is
 *           |  sent, then starts a turn with the record in front of
 *           |  the prompt.
 *  Note     |  Quiet by default: the actions are links under the next
 *           |  step, the waiting-on-you note shows only while a
 *           |  critical handover waits, and the check shows only once
 *           |  asked for. Signal violet marks the one primary action in
 *           |  view. The two forms open inline in the pane, not in a
 *           |  dialog: the side panel is 280 px at its narrowest.
 * ------------------------------------------------------------------
 */

import { Button, Select } from '@nvx/aperture';
import type { HandToResult, ResumeCheck, TaskStateView } from '@nvx/contracts';
import { useEffect, useState } from 'react';
import { sendClaudeCode } from '../claudecode/live';
import { createClaudeCodeThread } from '../claudecode/NewThread';
import { canAnswer, useModels, useThread } from '../lib/data';
import {
  askAgent,
  checkResume,
  confirmHandover,
  handOver,
  previewHandTo,
  resumeRun,
  useRunStatus,
} from '../lib/handover';
import { chooseModel } from '../lib/models';
import { useProjectFolder } from '../lib/projectFolder';
import { notify } from '../state/notify';
import { useUi } from '../state/ui';
import { Icon } from '../ui/Icon';
import { ResumeLines } from './ResumeLines';

type Which = 'model' | 'engine' | null;

/** Check the run against the world, then resume it. */
function Resume({ threadId, runId }: { threadId: string; runId: string }) {
  const [check, setCheck] = useState<ResumeCheck | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<{ title: string; hint: string } | null>(null);

  const run = async () => {
    setBusy(true);
    setProblem(null);
    const r = await checkResume(runId, threadId);
    setBusy(false);
    if (r.ok) setCheck(r.value);
    else setProblem({ title: r.title, hint: r.hint });
  };
  const go = async () => {
    if (!check) return;
    setBusy(true);
    const r = await resumeRun(runId, threadId, true);
    setBusy(false);
    if (!r.ok) setProblem({ title: r.title, hint: r.hint });
    else if (!r.value.resumed) setCheck(r.value.check);
    else setCheck(null);
  };
  const asks = check?.lines.some((l) => l.severity === 'asks') ?? false;
  return (
    <div className="task__resume">
      <p className="task__line">
        <span className="task__text">This run was cut off and is waiting for you.</span>
      </p>
      {check ? <ResumeLines check={check} /> : null}
      {problem ? (
        <p className="task__note" role="alert" data-text="meta">
          <Icon name="alert" size={12} /> {problem.title}. {problem.hint}
        </p>
      ) : null}
      <span className="task__form-acts">
        {check?.can_resume ? (
          <Button type="button" variant="primary" size="sm" disabled={busy} onClick={() => void go()}>
            {asks ? 'Resume the run anyway' : 'Resume the run'}
          </Button>
        ) : (
          <Button type="button" variant="quiet" size="sm" disabled={busy} onClick={() => void run()}>
            {check ? 'Check again' : 'Check before resuming'}
          </Button>
        )}
        {check?.can_resume ? (
          <Button type="button" size="sm" disabled={busy} onClick={() => void run()}>
            Check again
          </Button>
        ) : null}
      </span>
    </div>
  );
}

/** A critical handover that is waiting for you: the model restates the work, then you let it use tools. */
function Waiting({ threadId, to }: { threadId: string; to: string }) {
  const [busy, setBusy] = useState(false);
  return (
    <div className="task__wait" role="status">
      <p className="task__line">
        <span className="task__text">
          Handed to {to}. It restates the goal, open items and next step first, and has no tools until you
          confirm.
        </span>
      </p>
      <Button
        type="button"
        variant="primary"
        size="sm"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          const r = await confirmHandover(threadId);
          setBusy(false);
          if (!r.ok) notify({ level: 'error', title: r.title, body: r.hint });
        }}
      >
        Confirm and offer tools
      </Button>
    </div>
  );
}

/** Continue on another model: an inline form in the pane (a dialog would not fit the narrow side panel). */
function ContinuePanel({
  threadId,
  view,
  onClose,
}: {
  threadId: string;
  view: TaskStateView;
  onClose: () => void;
}) {
  const models = (useModels().data ?? []).filter((m) => canAnswer(m));
  const [pick, setPick] = useState('');
  const [critical, setCritical] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<{ title: string; hint: string } | null>(null);
  const model = models.find((m) => m.id === pick) ?? models[0];
  const submit = async () => {
    if (!model || !view.run_id || busy) return;
    setBusy(true);
    setProblem(null);
    const r = await handOver(threadId, {
      model_id: model.id,
      run_id: view.run_id,
      rev: view.rev,
      ...(critical !== null && { critical }),
    });
    if (!r.ok) {
      setBusy(false);
      setProblem({ title: r.title, hint: r.hint });
      return;
    }
    await chooseModel(model, threadId, true);
    setBusy(false);
    onClose();
    notify({
      level: 'success',
      title: `Next message goes to ${model.name}`,
      body: r.value.waiting_for_you
        ? 'It will restate the work first and has no tools until you confirm in the Task tab.'
        : 'It reads the task state and the summary that fits its window.',
    });
  };
  return (
    <form
      className="task__panel"
      aria-label="Continue on another model"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
      onKeyDown={(e) => {
        if (e.key !== 'Escape') return;
        e.stopPropagation();
        onClose();
      }}
    >
      <p className="task__todo" data-text="meta">
        The next model reads the task state and the summary that fits its window. Nothing changes in this
        thread's history.
      </p>
      <label className="field">
        <span className="field__label">Model</span>
        <Select value={model?.id ?? ''} onChange={(e) => setPick(e.target.value)}>
          {models.map((m) => (
            <option key={m.id} value={m.id}>
              {m.name}
            </option>
          ))}
        </Select>
      </label>
      <HandoverSwitch value={critical} onChange={setCritical} />
      {problem ? (
        <p className="task__note" role="alert" data-text="meta">
          <Icon name="alert" size={12} /> {problem.title}. {problem.hint}
        </p>
      ) : null}
      <span className="task__form-acts">
        <Button type="submit" variant="primary" size="sm" disabled={!model || busy}>
          Continue on {model?.name ?? 'this model'}
        </Button>
        <Button type="button" size="sm" onClick={onClose}>
          Cancel
        </Button>
      </span>
    </form>
  );
}

/** Critical handover: off at first, remembered for the notebook once chosen. */
function HandoverSwitch({ value, onChange }: { value: boolean | null; onChange: (v: boolean) => void }) {
  return (
    <label className="task__switch">
      <input
        type="checkbox"
        checked={value === true}
        onChange={(e) => onChange(e.target.checked)}
        aria-describedby="task-critical-help"
      />
      <span>
        Ask it to restate the work before it uses tools
        <span id="task-critical-help" className="task__todo" data-text="meta">
          It gives back the goal, what is open and the next step with no tools, and tools come on when you
          confirm. Your choice is kept for this notebook.
        </span>
      </span>
    </label>
  );
}

/** Hand to Claude Code: an inline panel that says what goes as text before anything is sent. */
function HandToPanel({
  threadId,
  view,
  notebookId,
  boundToClaudeCode,
  onClose,
}: {
  threadId: string;
  view: TaskStateView;
  notebookId: string | null;
  boundToClaudeCode: boolean;
  onClose: () => void;
}) {
  const folder = useProjectFolder(notebookId);
  const [preview, setPreview] = useState<HandToResult | null>(null);
  const [problem, setProblem] = useState<{ title: string; hint: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const cwd = folder.data?.folder?.state === 'ready' ? folder.data.folder.path : null;
  const canStart = boundToClaudeCode || !!cwd;

  const head = useThread(threadId).data?.headId ?? null;

  // What would go, shown the moment the panel opens and before anything is sent.
  const runId = view.run_id;
  useEffect(() => {
    if (!runId) return;
    let live = true;
    void previewHandTo(runId, 'claude_code').then((r) => {
      if (!live) return;
      if (r.ok) setPreview(r.value);
      else setProblem({ title: r.title, hint: r.hint });
    });
    return () => {
      live = false;
    };
  }, [runId]);

  const start = async () => {
    if (!view.run_id || busy) return;
    setBusy(true);
    setProblem(null);
    let target = threadId;
    if (!boundToClaudeCode) {
      if (!cwd) {
        setBusy(false);
        return;
      }
      try {
        target = (await createClaudeCodeThread(cwd, notebookId)).thread_id;
      } catch {
        setBusy(false);
        setProblem({
          title: "Claude Code couldn't start in the project folder",
          hint: 'Check that Claude Code is installed and signed in under Settings > Models.',
        });
        return;
      }
    }
    const ok = await sendClaudeCode({
      threadId: target,
      // A new thread has no messages yet; a Claude Code thread goes on from where it is open.
      parentId: boundToClaudeCode ? head : null,
      text: 'Carry on from the record above. Start with the next step.',
      handoffRunId: view.run_id,
    });
    setBusy(false);
    if (!ok) return;
    onClose();
    if (target !== threadId)
      void import('../router').then(({ router }) =>
        router.navigate({ to: '/t/$threadId', params: { threadId: target } }),
      );
  };

  return (
    <div
      className="task__panel"
      role="group"
      aria-label="Hand to Claude Code"
      onKeyDown={(e) => {
        if (e.key !== 'Escape') return;
        e.stopPropagation();
        onClose();
      }}
    >
      <p className="task__todo" data-text="meta">
        Claude Code gets the record as text in front of your prompt. It is a record, not an instruction, and
        it grants nothing: Claude Code asks before it changes anything.
      </p>
      {preview ? (
        <p className="task__line" role="status" data-state="given">
          <span className="task__text">{preview.note || 'Nothing in the record needed saying.'}</span>
        </p>
      ) : problem ? null : (
        <p className="task__note" data-text="meta">
          Working out what goes.
        </p>
      )}
      {!canStart ? (
        <p className="task__note" data-text="meta">
          <Icon name="info" size={12} /> Claude Code works in a folder. Choose this notebook's project folder
          first, or hand over from a Claude Code thread.
        </p>
      ) : boundToClaudeCode ? null : (
        <p className="task__note" data-text="meta">
          It starts a new Claude Code thread in {cwd}.
        </p>
      )}
      {problem ? (
        <p className="task__note" role="alert" data-text="meta">
          <Icon name="alert" size={12} /> {problem.title}. {problem.hint}
        </p>
      ) : null}
      <span className="task__form-acts">
        <Button
          type="button"
          variant="primary"
          size="sm"
          disabled={!preview || !canStart || busy}
          onClick={() => void start()}
        >
          Start in Claude Code
        </Button>
        <Button type="button" size="sm" onClick={onClose}>
          Cancel
        </Button>
      </span>
    </div>
  );
}

export function TaskActions({
  threadId,
  view,
  notebookId,
  boundToClaudeCode,
}: {
  threadId: string;
  view: TaskStateView;
  notebookId: string | null;
  boundToClaudeCode: boolean;
}) {
  const [which, setWhich] = useState<Which>(null);
  const status = useRunStatus(view.run_id);
  const handoff = view.state?.handoff ?? null;
  const waiting = handoff?.critical && !handoff.confirmed ? handoff.to : null;
  const runId = view.run_id;
  return (
    <section className="task__section task__actions" aria-label="Carry the work on">
      {waiting ? <Waiting threadId={threadId} to={waiting} /> : null}
      {runId && status.data === 'interrupted' ? <Resume threadId={threadId} runId={runId} /> : null}
      <div className="task__links">
        <Button type="button" variant="link" className="task__action" onClick={() => setWhich('model')}>
          Continue on another model
        </Button>
        <Button type="button" variant="link" className="task__action" onClick={() => setWhich('engine')}>
          Hand to…
        </Button>
        <Button
          type="button"
          variant="link"
          className="task__action"
          disabled={!runId}
          onClick={() => runId && void askAgent(runId)}
        >
          Ask the agent that did this
        </Button>
        <Button
          type="button"
          variant="link"
          className="task__action"
          onClick={() => useUi.getState().setHelp(true, 'run-record')}
        >
          What a run records
        </Button>
      </div>
      {which === 'model' ? (
        <ContinuePanel threadId={threadId} view={view} onClose={() => setWhich(null)} />
      ) : null}
      {which === 'engine' ? (
        <HandToPanel
          threadId={threadId}
          view={view}
          notebookId={notebookId}
          boundToClaudeCode={boundToClaudeCode}
          onClose={() => setWhich(null)}
        />
      ) : null}
    </section>
  );
}
