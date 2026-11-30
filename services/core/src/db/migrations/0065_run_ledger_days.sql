-- RL1c: automation parent runs, compute effects, the daily roll-up and the move of compute.agent_ledger.
--
-- 1. core.run_ledger gains what an automation firing and a compute action record: the automation id, the
--    trigger (schedule, run_now, late) and the outcome (sent, busy, unchanged, skipped, failed), and the
--    compute effects (create, start, stop, terminate, with the node, the listed rate and the reason).
--    A parent run has no core.runs row of its own: it is a ledger row, settled when the firing ends.
--    The chat turn an automation starts is its child (parent_run_id, here and on core.runs).
-- 2. core.run_ledger_days: per-run rows older than 90 days (Free) roll into one row per day, kind, engine,
--    model and notebook, then are removed (runs/ledger.ts rollUp, on the cleanup job). There is no thread
--    column and no content. Counts, tokens and money by basis; plan is the list price a plan covered.
-- 3. The action log kept in the settings key compute.agent_ledger moves into the ledger as `compute` rows
--    (backfilled), copied here and then dropped from the setting. The node, user and spend bookkeeping that
--    the agent's rules read stays in the setting; only the history moved. An entry whose thread was purged
--    is not brought over (its thread's rows are deleted by design).
-- 4. core.runs.kind also allows compute and extension, so a kind the ledger carries is never refused by a check.
--
-- Additive: an older Core ignores the columns and the table. Rolling back drops only these.
alter table core.run_ledger add column if not exists automation_id text;
alter table core.run_ledger add column if not exists automation_trigger text;
alter table core.run_ledger add column if not exists automation_outcome text;
alter table core.run_ledger add column if not exists compute_effects jsonb;
create index if not exists run_ledger_automation on core.run_ledger (automation_id, queued_at desc) where automation_id is not null;
create index if not exists run_ledger_queued on core.run_ledger (queued_at);

alter table core.runs drop constraint if exists runs_kind_check;
alter table core.runs add constraint runs_kind_check
  check (kind in ('chat_turn','agent','research','factcheck','automation','diagnostic','flow_try','claude_code','compute','extension'));

create table if not exists core.run_ledger_days (
  workspace_id text not null references core.workspaces(id),
  day date not null,
  kind text not null,
  engine text not null,
  -- '' when the run named no model; '' when it had no notebook.
  model text not null default '',
  notebook_id text not null default '',
  runs integer not null default 0,
  succeeded integer not null default 0,
  failed integer not null default 0,
  stopped integer not null default 0,
  input_tokens bigint not null default 0,
  output_tokens bigint not null default 0,
  cached_tokens bigint not null default 0,
  reported_usd numeric not null default 0,
  estimated_usd numeric not null default 0,
  plan_usd numeric not null default 0,
  unrecorded integer not null default 0,
  updated_at timestamptz not null default now(),
  primary key (workspace_id, day, kind, engine, model, notebook_id)
);
create index if not exists run_ledger_days_day on core.run_ledger_days (workspace_id, day desc);

-- The move. Each old log entry becomes one settled `compute` row; running it twice adds nothing.
insert into core.run_ledger
  (run_id, workspace_id, kind, notebook_id, thread_id, trace_id, status, queued_at, started_at, ended_at, settled_at,
   engine, cost_basis, backfilled, compute_effects)
select
  'cmp_' || substr(md5(s.workspace_id || e.value::text || e.ord::text), 1, 24),
  s.workspace_id, 'compute',
  (select t.notebook_id from core.threads t where t.id = e.value->>'thread'),
  nullif(e.value->>'thread', ''),
  repeat('0', 32), 'succeeded',
  (e.value->>'at')::timestamptz, (e.value->>'at')::timestamptz, (e.value->>'at')::timestamptz, (e.value->>'at')::timestamptz,
  'local', 'none', true,
  jsonb_build_array(jsonb_build_object(
    'at', e.value->>'at',
    'action', e.value->>'action',
    'by', 'agent',
    'node_id', e.value->>'node',
    'node_name', null,
    'rate_usd_hour', null,
    'expected_hours', null,
    'estimated_usd', null,
    'settled_usd', null,
    'reason', left(coalesce(e.value->>'reason', ''), 500),
    'note', left(coalesce(e.value->>'note', ''), 200)))
from (
  select st.key, w.id as workspace_id, st.value
  from core.settings st cross join lateral (select id from core.workspaces order by created_at limit 1) w
  where st.key = 'compute.agent_ledger' and jsonb_typeof(st.value->'log') = 'array'
) s
cross join lateral jsonb_array_elements(s.value->'log') with ordinality as e(value, ord)
where e.value->>'action' in ('create', 'start', 'restart', 'stop', 'terminate')
  and e.value->>'at' is not null
  and (nullif(e.value->>'thread', '') is null or exists (select 1 from core.threads t where t.id = e.value->>'thread'))
on conflict (run_id) do nothing;

update core.settings set value = value - 'log', updated_at = now()
where key = 'compute.agent_ledger' and value ? 'log';
