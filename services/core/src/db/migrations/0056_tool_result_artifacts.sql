-- RL6: large tool results stored aside.
--
-- core.tool_artifacts holds the full text of a tool result that was too large to send to the model as it
-- is (the model gets a short summary and fetches parts of it). One row per tool call of a run; asking again
-- for the same call returns the same row. notebook_id is the notebook the run was in (null outside one):
-- a fetch can read only rows of its own run and notebook. The full result is also in the message and the
-- run's record, which is what the person sees.
--
-- core.tool_artifact_use counts what a run has fetched, so fetching is a budget like any other step.
create table if not exists core.tool_artifacts (
  id text primary key,
  run_id text not null references core.runs(id) on delete cascade,
  thread_id text,
  notebook_id text,
  call_id text not null,
  tool text not null,
  kind text not null check (kind in ('text', 'json')),
  size integer not null,
  content text not null,
  created_at timestamptz not null default now(),
  unique (run_id, call_id)
);
create index if not exists tool_artifacts_created on core.tool_artifacts (created_at);

create table if not exists core.tool_artifact_use (
  run_id text primary key references core.runs(id) on delete cascade,
  fetches integer not null default 0,
  chars integer not null default 0
);
