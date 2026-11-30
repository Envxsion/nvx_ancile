-- R1 (0.2.0): the autonomy tiers, approvals by tier, and decisions per run.
--
-- 1. core.autonomy_tiers: a tier set for every private notebook, one notebook or one thread. The global tier
--    stays where it was (the permission preset setting, read as a tier). target_id is '' for the private row.
--    The narrowest row wins (packages/contracts/src/autonomy.ts resolveAutonomy). A thread or notebook purge
--    deletes its row (threads/purge-plan.ts, notebooks purge).
-- 2. core.approvals.approved_args: the full action the person approved (the real arguments, or the ones they
--    edited), beside the hash 0047 keeps, so a run resumed later runs exactly what was approved.
--    core.approvals.similar_offer: what "Allow similar" covered when the person chose it (the grant it became).
--    The append-only core.approval_records keeps only the hash, as before.
-- 3. core.run_steps.call_key: a step's key from its run, tool, canonical arguments and occurrence (R1, after
--    rakazo's and OpenDots's ideas), so a retried run never does the same effect twice.
-- 4. core.run_ledger.decisions: the run's tally of permission decisions (by rung, with or without a model, and
--    the asks the per-run cap caused). Counts only.
--
-- Additive: an older Core ignores the new table and columns. Rolling back drops only these.

create table if not exists core.autonomy_tiers (
  scope text not null check (scope in ('private', 'notebook', 'thread')),
  target_id text not null default '' check (target_id ~ '^[A-Za-z0-9_-]{0,64}$'),
  tier text not null check (tier in ('manual', 'balanced', 'auto')),
  set_at timestamptz not null default now(),
  primary key (scope, target_id),
  check ((scope = 'private') = (target_id = ''))
);

alter table core.approvals add column if not exists approved_args jsonb;
-- (`similar` alone is a reserved word in Postgres: SIMILAR TO.)
alter table core.approvals add column if not exists similar_offer jsonb;

alter table core.run_steps add column if not exists call_key text;
create unique index if not exists run_steps_call_key on core.run_steps (run_id, call_key)
  where call_key is not null;

alter table core.run_ledger add column if not exists decisions jsonb;
