-- DI3 part A (0.2.0): surfaces. A surface a model sent through surface_emit (and that Core's checker passed) is kept
-- so an answer's block can refer to it by id, and so a question that waits for the person survives a restart.
-- `spec` is the small typed format of packages/contracts/src/surface.ts: question, option, field and cell text,
-- never a file's contents. `status` is shown (nothing waits), waiting (the run is paused on it), answered,
-- timed_out (the default was used) or dismissed. `answer` holds ids and values, never labels. `private` is set when
-- the thread's scope keeps its data on this computer; `tainted` when the run had read outside content.
-- (run_id, call_id) is unique, so a call run again after a restart finds its own surface instead of making another.
-- Deleted with the thread (the purge plan); thread_id is plain text.
create table if not exists core.surfaces (
  id text primary key,
  workspace_id text not null,
  thread_id text,
  notebook_id text,
  run_id text,
  call_id text,
  kind text not null,
  spec jsonb not null,
  catalog integer not null default 0,
  source text not null default 'model',
  private boolean not null default false,
  tainted boolean not null default false,
  status text not null default 'shown',
  wait boolean not null default false,
  deadline timestamptz,
  answer jsonb,
  created_at timestamptz not null default now(),
  answered_at timestamptz
);
create index if not exists surfaces_thread_idx on core.surfaces (thread_id, created_at desc);
create index if not exists surfaces_waiting_idx on core.surfaces (status) where status = 'waiting';
create unique index if not exists surfaces_call_idx on core.surfaces (run_id, call_id)
  where run_id is not null and call_id is not null;
