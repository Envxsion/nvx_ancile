-- HO2a: each run's task state. An append-only log of closed, versioned events per run (the goal, what was
-- decided and why, which files really changed, what is open and what comes next, and the write-ahead marks
-- of each step), and the state folded from it, cached one row per run. The state of a thread is the state of
-- its latest run on the branch; a run's fold starts from the run before it (base_run_id).
--
-- The log holds ids, hashes, paths relative to the project folder and short lines. It never holds thread
-- text, tool output, or note or source content. thread_id, notebook_id and run_id are plain text with no
-- foreign key, like the run ledger: a thread purge and a notebook purge delete these rows by id
-- (threads/purge-plan.ts, notebooks/purge-plan.ts), and records of an uninstalled extension stay readable.
-- `private` is copied from the notebook so a reader can be refused without joining.
--
-- Additive: an older Core ignores both tables. Rolling back drops only these.
create table if not exists core.run_state_events (
  run_id text not null,
  seq integer not null,
  workspace_id text not null references core.workspaces(id),
  thread_id text not null,
  notebook_id text,
  private boolean not null default false,
  kind text not null,
  payload jsonb not null,
  principal text,
  cause text not null,
  trust text not null,
  v integer not null default 1,
  at timestamptz not null default now(),
  primary key (run_id, seq)
);
create index if not exists run_state_events_thread_idx on core.run_state_events (thread_id, at);
create index if not exists run_state_events_notebook_idx on core.run_state_events (notebook_id) where notebook_id is not null;

create table if not exists core.task_states (
  run_id text primary key,
  workspace_id text not null references core.workspaces(id),
  thread_id text not null,
  notebook_id text,
  private boolean not null default false,
  base_run_id text,
  state jsonb not null,
  last_seq integer not null default 0,
  v integer not null default 1,
  rev integer not null default 0,
  updated_at timestamptz not null default now()
);
create index if not exists task_states_thread_idx on core.task_states (thread_id, updated_at desc);
create index if not exists task_states_notebook_idx on core.task_states (notebook_id) where notebook_id is not null;
