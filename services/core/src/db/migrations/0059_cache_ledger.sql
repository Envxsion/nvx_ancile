-- CA7: the cache ledger. One row per model call: what the provider's cache read, wrote and
-- missed, what the call cost and what it would have cost cold, and, for a call that read less
-- than it could, a reason from a closed list (contracts cache-ledger.ts). `line` is the thread,
-- branch and shard the call belongs to (or its purpose, for a call outside a thread); the reason
-- is worked out against the previous row on the same line, using `fingerprint` (the hashes of the
-- tools, the system prompt's two parts and each message as sent). Null cache counts mean the
-- provider reported none, never zero. Kept 90 days, pruned by the cleanup job (no timer of its own).
create table if not exists core.cache_ledger (
  id bigserial primary key,
  workspace_id text not null references core.workspaces(id),
  at timestamptz not null default now(),
  started_at timestamptz not null,
  line text not null,
  thread_id text,
  notebook_id text,
  epoch_id text,
  purpose text not null,
  run_id text,
  trace_id text,
  model_id text not null,
  provider text not null,
  served_provider text,
  chain_index integer not null default 0,
  input_tokens bigint not null default 0,
  output_tokens bigint not null default 0,
  hit_tokens bigint,
  write_tokens bigint,
  write_1h_tokens bigint,
  miss_tokens bigint,
  outcome text not null,
  reason text,
  evidence jsonb not null default '{}'::jsonb,
  cost_usd numeric not null default 0,
  cost_if_cold_usd numeric not null default 0,
  price_source text not null default 'list',
  price_version text,
  fingerprint jsonb,
  saved jsonb
);
create index if not exists cache_ledger_ws_at on core.cache_ledger (workspace_id, at);
create index if not exists cache_ledger_line on core.cache_ledger (line, at desc, id desc);
-- RL1 rolls the ledger up per run. A call outside a run has no run_id: null is normal, never an error.
create index if not exists cache_ledger_run on core.cache_ledger (run_id) where run_id is not null;
