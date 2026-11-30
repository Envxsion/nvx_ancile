-- RL1a: the run ledger. One row per run, whatever its kind: what it was, where, which models, how long,
-- what it cost (or an estimate, marked as one) and how it ended. No content: ids, counts, money and
-- times only. It is written at each move of the run (created, claimed, saved) inside the same transaction
-- as the status write (runs/ledger.ts), and settled when the run ends. Cost is assembled from what Usage
-- already counts (the message's usage, core.model_calls, core.cache_ledger by run_id); it is attribution,
-- never a fourth source of spend, and a settled row is never repriced.
--
-- A null count or amount means "not recorded" (an older run, a provider that reported nothing), never 0.
-- Rows are kept 90 days (Free); RL1c rolls older ones into daily totals on the cleanup job.
-- A thread purge deletes its runs' rows (their money is already in usage_archive and model_calls).
-- Backfilled rows (made at start from runs that predate the ledger) say so.
--
-- Additive: an older Core ignores the table and the column. Rolling back drops only these.
alter table core.runs add column if not exists parent_run_id text;

create table if not exists core.run_ledger (
  run_id text primary key,
  workspace_id text not null references core.workspaces(id),
  kind text not null,
  parent_run_id text,
  notebook_id text,
  thread_id text,
  trace_id text not null,
  principal text,
  extension_id text,
  extension_version text,
  manifest_hash text,
  status text not null,
  stalled boolean not null default false,
  queued_at timestamptz not null,
  started_at timestamptz,
  ended_at timestamptz,
  -- When the run last began running; the time since is added to active_ms when it stops running.
  running_since timestamptz,
  active_ms bigint,
  engine text not null default 'gateway',
  models jsonb not null default '[]'::jsonb,
  rounds integer,
  tool_calls integer,
  approvals integer,
  effects_total integer,
  input_tokens bigint,
  output_tokens bigint,
  cached_tokens bigint,
  cache_write_tokens bigint,
  cost_usd numeric,
  plan_usd numeric,
  cost_basis text not null default 'none',
  rates_at timestamptz,
  cache jsonb,
  error_code text,
  stopped_by text,
  backfilled boolean not null default false,
  settled_at timestamptz,
  updated_at timestamptz not null default now()
);
create index if not exists run_ledger_ws_queued on core.run_ledger (workspace_id, queued_at desc, run_id desc);
create index if not exists run_ledger_notebook on core.run_ledger (notebook_id, queued_at desc) where notebook_id is not null;
create index if not exists run_ledger_thread on core.run_ledger (thread_id) where thread_id is not null;
create index if not exists run_ledger_kind_status on core.run_ledger (kind, status);
create index if not exists run_ledger_parent on core.run_ledger (parent_run_id) where parent_run_id is not null;
