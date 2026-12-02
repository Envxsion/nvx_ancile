/**
 * ------------------------------------------------------------------
 *  Title    |  Task
 *  Ref      |  ROADMAP.md HO2 · spec RL1 (6, 6b, HO2b) · DESIGN.md
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The side panel's Task tab: what this thread's work is
 *           |  for and where it stands. The goal, the plan, what was
 *           |  decided (the reason on hover), the files the work
 *           |  changed with an applied, proposed or declined mark, what
 *           |  is still open and the next step. It is the same short
 *           |  record the model reads at the end of a request.
 *  How      |  Read from GET /threads/:id/task-state. Every line can be
 *           |  edited: the pencil beside it (shown on hover and focus,
 *           |  always on touch) turns the line into a field; Enter saves,
 *           |  Escape leaves it. A change is sent with the run and
 *           |  revision on screen. If another window or a run moved the
 *           |  state first, nothing is written, the panel says so in one
 *           |  line and offers to reload. A file whose bytes on disk are
 *           |  no longer the ones the run left says "Changed since": the
 *           |  file wins, the record is not patched.
 *  Note     |  Quiet by default: the tab is shown only when the state
 *           |  says more than the title, and the notes about the record
 *           |  itself (refreshed when, a refresh that failed, private
 *           |  with no local summary, long enough to be shortened) show
 *           |  only when they apply. HO2c adds, under the next step,
 *           |  Resume (for a run that was cut off), Continue on another
 *           |  model, Hand to… and Ask the agent that did this
 *           |  (drawer/TaskActions.tsx).
 * ------------------------------------------------------------------
 */

import { Button, IconButton, Input, Select } from '@nvx/aperture';
import type { TaskState, TaskStateEdit, TaskStateView } from '@nvx/contracts';
import { useEffect, useRef, useState } from 'react';
import { useThread } from '../lib/data';
import { relative } from '../lib/format';
import { editTaskState, FILE_MARKS, goalSourceWords, overBoundWords, useTaskState } from '../lib/taskstate';
import { Icon } from '../ui/Icon';
import { LoadFailed } from '../ui/LoadFailed';
import { EmptyState, Skeleton, Tip } from '../ui/primitives';
import { TaskActions } from './TaskActions';

type Editing = { key: string; rev: number } | null;

interface Ctx {
  view: TaskStateView;
  editing: Editing;
  begin: (key: string) => void;
  stop: () => void;
  send: (edit: TaskStateEdit) => Promise<boolean>;
}

/** A pencil that shows on hover and focus, and always where there is no hover. */
function Pencil({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <IconButton type="button" size="sm" className="task__edit" label={label} onClick={onClick}>
      <Icon name="edit" size={13} />
    </IconButton>
  );
}

/** One field, saved on Enter and left on Escape. */
function Field({
  value,
  label,
  onSave,
  onCancel,
  extra,
  max = 300,
}: {
  value: string;
  label: string;
  onSave: (text: string) => Promise<boolean>;
  onCancel: () => void;
  extra?: React.ReactNode;
  max?: number;
}) {
  const [text, setText] = useState(value);
  const [busy, setBusy] = useState(false);
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => ref.current?.focus(), []);
  const clean = text.replace(/\s+/g, ' ').trim();
  return (
    <form
      className="task__form"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!clean || busy) return;
        setBusy(true);
        const ok = await onSave(clean);
        if (!ok) setBusy(false);
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.stopPropagation();
          onCancel();
        }
      }}
    >
      <Input
        ref={ref}
        className="task__input"
        aria-label={label}
        value={text}
        maxLength={max}
        onChange={(e) => setText(e.target.value)}
      />
      {extra}
      <span className="task__form-acts">
        <Button type="submit" variant="primary" size="sm" disabled={!clean || busy}>
          Save change
        </Button>
        <Button type="button" size="sm" onClick={onCancel}>
          Cancel
        </Button>
      </span>
    </form>
  );
}

function Section({
  title,
  children,
  act,
}: {
  title: string;
  children: React.ReactNode;
  act?: React.ReactNode;
}) {
  return (
    <section className="task__section">
      <h3 className="task__h">
        {title}
        {act}
      </h3>
      {children}
    </section>
  );
}

function Goal({ s, c }: { s: TaskState; c: Ctx }) {
  if (!s.goal) return null;
  const key = 'goal';
  return (
    <Section title="Goal">
      {c.editing?.key === key ? (
        <Field
          value={s.goal.text}
          label="Goal"
          onSave={(text) => c.send({ op: 'goal', text })}
          onCancel={c.stop}
        />
      ) : (
        <p className="task__line" title={goalSourceWords(s.goal.source)}>
          <span className="task__text">{s.goal.text}</span>
          {s.goal.source === 'title' ? (
            <span className="task__meta" data-text="meta">
              From the thread title
            </span>
          ) : null}
          {s.goal.trust === 'person' ? (
            <Tip label="From your words" side="top">
              {/* QF15h: the same quiet dot as on a decision; only words you typed get it. */}
              <span className="task__mark" role="img" aria-label="From your words" data-trust="person" />
            </Tip>
          ) : null}
          <Pencil label="Edit the goal" onClick={() => c.begin(key)} />
        </p>
      )}
    </Section>
  );
}

function Plan({ s, c }: { s: TaskState; c: Ctx }) {
  if (!s.plan.length) return null;
  const save = (i: number, text: string | null) =>
    c.send({
      op: 'plan',
      steps: s.plan.flatMap((p, j) => (j !== i ? [p] : text === null ? [] : [text])),
    });
  return (
    <Section title="Plan">
      <ol className="task__list task__list--num">
        {s.plan.map((p, i) => {
          const key = `plan:${i}`;
          return (
            // biome-ignore lint/suspicious/noArrayIndexKey: a plan step has no id; its place is its identity
            <li key={i} className="task__item">
              {c.editing?.key === key ? (
                <Field
                  value={p}
                  label={`Plan step ${i + 1}`}
                  max={200}
                  onSave={(text) => save(i, text)}
                  onCancel={c.stop}
                  extra={
                    s.plan.length > 1 ? (
                      <Button type="button" size="sm" onClick={() => void save(i, null)}>
                        Remove step
                      </Button>
                    ) : null
                  }
                />
              ) : (
                <p className="task__line">
                  <span className="task__text">{p}</span>
                  <Pencil label={`Edit plan step ${i + 1}`} onClick={() => c.begin(key)} />
                </p>
              )}
            </li>
          );
        })}
      </ol>
    </Section>
  );
}

function Decisions({ s, c }: { s: TaskState; c: Ctx }) {
  if (!s.decisions.length && !s.folded.decisions) return null;
  return (
    <Section title="Decisions">
      <ul className="task__list">
        {s.folded.decisions ? (
          <li className="task__meta" data-text="meta">
            and {s.folded.decisions.toLocaleString('en-GB')} earlier{' '}
            {s.folded.decisions === 1 ? 'decision' : 'decisions'}
          </li>
        ) : null}
        {s.decisions.map((d) => {
          const key = `decision:${d.seq}`;
          return (
            <li key={d.seq} className="task__item">
              {c.editing?.key === key ? (
                <DecisionForm d={d} c={c} />
              ) : (
                <p className="task__line">
                  <Tip label={d.why} side="left">
                    <button type="button" className="task__text task__reason">
                      {d.what}
                    </button>
                  </Tip>
                  {d.trust === 'person' ? (
                    <Tip label="From your words" side="top">
                      {/* QF15f: a quiet dot with no words; the tooltip says it. Only text you typed gets it. */}
                      <span
                        className="task__mark"
                        role="img"
                        aria-label="From your words"
                        data-trust="person"
                      />
                    </Tip>
                  ) : null}
                  <Pencil label={`Edit the decision: ${d.what}`} onClick={() => c.begin(key)} />
                </p>
              )}
            </li>
          );
        })}
      </ul>
    </Section>
  );
}

function DecisionForm({ d, c }: { d: TaskState['decisions'][number]; c: Ctx }) {
  const [why, setWhy] = useState(d.why);
  const whyClean = why.replace(/\s+/g, ' ').trim();
  return (
    <Field
      value={d.what}
      label="What was decided"
      onSave={(what) =>
        whyClean ? c.send({ op: 'decision_edit', seq: d.seq, what, why: whyClean }) : Promise.resolve(false)
      }
      onCancel={c.stop}
      extra={
        <>
          <Input
            className="task__input"
            aria-label="The reason"
            value={why}
            maxLength={400}
            onChange={(e) => setWhy(e.target.value)}
          />
          <Button type="button" size="sm" onClick={() => void c.send({ op: 'decision_remove', seq: d.seq })}>
            Remove decision
          </Button>
        </>
      }
    />
  );
}

function FileMark({ f, c, changed }: { f: TaskState['files'][number]; c: Ctx; changed: boolean }) {
  const key = `file:${f.path}`;
  const [status, setStatus] = useState<'applied' | 'proposed' | 'declined'>(
    f.status === 'reverted' ? 'applied' : f.status,
  );
  if (c.editing?.key === key)
    return (
      <form
        className="task__form"
        onSubmit={async (e) => {
          e.preventDefault();
          await c.send({ op: 'file_mark', path: f.path, status });
        }}
        onKeyDown={(e) => {
          if (e.key !== 'Escape') return;
          e.stopPropagation();
          c.stop();
        }}
      >
        <span className="task__path">{f.path}</span>
        <Select
          className="task__select"
          aria-label={`Mark for ${f.path}`}
          value={status}
          onChange={(e) => setStatus(e.target.value as typeof status)}
        >
          <option value="applied">Applied</option>
          <option value="proposed">Proposed</option>
          <option value="declined">Declined</option>
        </Select>
        <span className="task__form-acts">
          <Button type="submit" variant="primary" size="sm">
            Save change
          </Button>
          <Button type="button" size="sm" onClick={c.stop}>
            Cancel
          </Button>
        </span>
      </form>
    );
  return (
    <p className="task__line task__file" data-changed={changed || undefined}>
      <span className="task__path" title={f.path}>
        {f.path}
      </span>
      <span className="task__filemark" data-mark={f.status} data-text="meta">
        {FILE_MARKS[f.status] ?? f.status}
      </span>
      {changed ? (
        <Tip label="The file on disk is not the one this run left. The file on disk wins." side="left">
          <button type="button" className="task__changed task__reason" data-text="meta">
            <Icon name="warn" size={12} /> Changed since
          </button>
        </Tip>
      ) : null}
      {f.status !== 'reverted' ? (
        <Pencil label={`Change the mark for ${f.path}`} onClick={() => c.begin(key)} />
      ) : null}
    </p>
  );
}

function Files({ s, c }: { s: TaskState; c: Ctx }) {
  if (!s.files.length && !s.folded.files) return null;
  const changed = new Set(c.view.changed_since);
  return (
    <Section title="Files">
      <ul className="task__list">
        {s.folded.files ? (
          <li className="task__meta" data-text="meta">
            and {s.folded.files.toLocaleString('en-GB')} earlier {s.folded.files === 1 ? 'file' : 'files'}
          </li>
        ) : null}
        {s.files.map((f) => (
          <li key={f.path} className="task__item">
            <FileMark f={f} c={c} changed={changed.has(f.path)} />
          </li>
        ))}
      </ul>
    </Section>
  );
}

function AddItem({ c }: { c: Ctx }) {
  const [kind, setKind] = useState<'question' | 'todo'>('todo');
  if (c.editing?.key !== 'add-item')
    return (
      <Button type="button" variant="link" className="task__add" onClick={() => c.begin('add-item')}>
        <Icon name="plus" size={12} /> Add an open item
      </Button>
    );
  return (
    <Field
      value=""
      label="New open item"
      max={200}
      onSave={(text) => c.send({ op: 'item_add', kind, text })}
      onCancel={c.stop}
      extra={
        <Select
          className="task__select"
          aria-label="Kind of item"
          value={kind}
          onChange={(e) => setKind(e.target.value as typeof kind)}
        >
          <option value="todo">To do</option>
          <option value="question">Question</option>
        </Select>
      }
    />
  );
}

function Items({ s, c }: { s: TaskState; c: Ctx }) {
  const [showSettled, setShowSettled] = useState(false);
  const open = s.items.filter((i) => i.open).sort((a, b) => a.seq - b.seq);
  const settled = s.items.filter((i) => !i.open).sort((a, b) => b.seq - a.seq);
  return (
    <Section title="Open">
      <ul className="task__list">
        {open.map((i) => {
          const key = `item:${i.item_id}`;
          return (
            <li key={i.item_id} className="task__item task__item--open">
              {c.editing?.key === key ? (
                <Field
                  value={i.text}
                  label={i.kind === 'question' ? 'Question' : 'To do'}
                  max={200}
                  onSave={(text) => c.send({ op: 'item_edit', item_id: i.item_id, text })}
                  onCancel={c.stop}
                />
              ) : (
                <p className="task__line">
                  <IconButton
                    type="button"
                    size="sm"
                    className="task__done"
                    label={`Mark done: ${i.text}`}
                    onClick={() => void c.send({ op: 'item_close', item_id: i.item_id })}
                  >
                    <Icon name="check" size={13} />
                  </IconButton>
                  <span className="task__text">
                    <span className="task__kind" data-text="meta">
                      {i.kind === 'question' ? 'Question' : 'To do'}
                    </span>{' '}
                    {i.text}
                  </span>
                  <Pencil label={`Edit: ${i.text}`} onClick={() => c.begin(key)} />
                </p>
              )}
            </li>
          );
        })}
      </ul>
      <AddItem c={c} />
      {settled.length || s.folded.closed_items ? (
        <div className="task__settled">
          <Button
            type="button"
            variant="link"
            className="task__toggle"
            aria-expanded={showSettled}
            onClick={() => setShowSettled((v) => !v)}
          >
            <Icon name={showSettled ? 'chevronDown' : 'chevronRight'} size={12} /> Settled{' '}
            <span data-num>{(settled.length + s.folded.closed_items).toLocaleString('en-GB')}</span>
          </Button>
          {showSettled ? (
            <ul className="task__list">
              {settled.slice(0, 20).map((i) => (
                <li key={i.item_id} className="task__item">
                  <p className="task__line">
                    <span className="task__text task__text--done">{i.text}</span>
                    <Button
                      type="button"
                      variant="link"
                      className="task__reopen"
                      onClick={() => void c.send({ op: 'item_reopen', item_id: i.item_id })}
                    >
                      Reopen
                    </Button>
                  </p>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}
    </Section>
  );
}

function Next({ s, c }: { s: TaskState; c: Ctx }) {
  if (!s.next) return null;
  return (
    <Section title="Next">
      {c.editing?.key === 'next' ? (
        <Field
          value={s.next}
          label="Next step"
          onSave={(text) => c.send({ op: 'next', text })}
          onCancel={c.stop}
        />
      ) : (
        <p className="task__line">
          <span className="task__text">{s.next}</span>
          <Pencil label="Edit the next step" onClick={() => c.begin('next')} />
        </p>
      )}
    </Section>
  );
}

function Notes({ view }: { view: TaskStateView }) {
  const long = overBoundWords(view.render);
  const at = view.refreshed_at ? relative(view.refreshed_at) : null;
  return (
    <div className="task__notes">
      {view.refresh_failed ? (
        <p className="task__note" role="status" data-text="meta">
          <Icon name="warn" size={12} />{' '}
          {at
            ? `The latest summary could not be made. This is from the one ${at}.`
            : 'The summary could not be made, so this holds only what the tools and you recorded.'}
        </p>
      ) : at ? (
        <p className="task__note" data-text="meta">
          Summarised {at}
        </p>
      ) : null}
      {view.private_unrefreshed ? (
        <p className="task__note" data-text="meta">
          <Icon name="info" size={12} /> This notebook is private and no model on this computer has summarised
          the thread yet, so only what the tools and you recorded is here.
        </p>
      ) : null}
      {long ? (
        <p className="task__note" data-text="meta">
          {long}
        </p>
      ) : null}
    </div>
  );
}

function Body({ threadId, view, reload }: { threadId: string; view: TaskStateView; reload: () => unknown }) {
  const [editing, setEditing] = useState<Editing>(null);
  const [changed, setChanged] = useState(false);
  // The state moved while a field was open (another window, or a run): the draft is for an old version.
  const movedUnderEdit = !!editing && view.rev !== editing.rev;
  const stale = changed || movedUnderEdit;
  const s = view.state as TaskState;
  const thread = useThread(threadId).data;
  const ctx: Ctx = {
    view,
    editing,
    begin: (key) => setEditing({ key, rev: view.rev }),
    stop: () => setEditing(null),
    send: async (edit) => {
      const r = await editTaskState(threadId, view, [edit]);
      if (r.ok) {
        setEditing(null);
        setChanged(false);
        return true;
      }
      if (r.reason === 'changed' || r.reason === 'gone') {
        setChanged(true);
        void reload();
      }
      return false;
    },
  };
  return (
    <div className="panel task task-pane" data-stale={stale || undefined}>
      {stale ? (
        <p className="task__stale" role="alert">
          <Icon name="alert" size={13} /> This changed in another window or while the work ran. Nothing was
          saved.
          <Button
            type="button"
            variant="quiet"
            size="sm"
            onClick={() => {
              setEditing(null);
              setChanged(false);
              void reload();
            }}
          >
            Reload
          </Button>
        </p>
      ) : null}
      <Goal s={s} c={ctx} />
      <Plan s={s} c={ctx} />
      <Decisions s={s} c={ctx} />
      <Files s={s} c={ctx} />
      <Items s={s} c={ctx} />
      <Next s={s} c={ctx} />
      <TaskActions
        threadId={threadId}
        view={view}
        notebookId={thread?.notebookId ?? null}
        boundToClaudeCode={!!thread?.claudeCode}
      />
      <Notes view={view} />
    </div>
  );
}

export function TaskPanel({ threadId }: { threadId: string }) {
  const q = useTaskState(threadId);
  const view = q.data;
  if (view?.shown && view.state) return <Body threadId={threadId} view={view} reload={() => q.refetch()} />;
  return (
    <div className="panel task-pane">
      {q.isPending ? (
        <Skeleton lines={5} label="Loading the task state" />
      ) : q.isError && !q.data ? (
        <LoadFailed compact error={q.error} what="The task state" onRetry={() => q.refetch()} />
      ) : (
        <EmptyState
          icon="logs"
          title="Nothing recorded yet"
          body="This fills in as the work gets a goal, decisions or files to keep."
        />
      )}
    </div>
  );
}
