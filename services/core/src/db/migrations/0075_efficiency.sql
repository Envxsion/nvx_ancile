-- RF1a (0.2.0): the efficiency layer, part 1.
--
-- 1. core.tool_evidence: per notebook and tool, how many prompts and threads it was offered in and not used,
--    and whether it was ever used here. Counts and ids only. Written once per finished turn
--    (efficiency/lean.ts foldTurn), read when a new thread starts. TokenEconomizer's evidence rule
--    (Apache-2.0, see NOTICE): a tool is left out only after enough prompts and threads without it.
-- 2. core.lean_context: per notebook, the tools left out of new threads now, the ones waiting for the notebook
--    to rest an hour, the ones proposed to the person, the ones the person gave back (never left out again by
--    itself), and the list before the last change (for Undo).
-- 3. core.signals: three more kinds (stuck, spared, tokens_saved), the efficiency layer's notes.
--
-- Additive: an older Core ignores the new tables; the wider CHECK still holds every older row. Rolling back
-- drops the two tables and puts the narrower CHECK back after deleting rows of the three new kinds.

create table if not exists core.tool_evidence (
  notebook_id text not null check (notebook_id ~ '^[A-Za-z0-9_-]{1,64}$'),
  tool text not null check (tool ~ '^[A-Za-z0-9._:/@+-]{1,160}$'),
  prompts integer not null default 0 check (prompts >= 0),
  -- The distinct threads those prompts were in (at most 16 kept: the rule never needs more than 15).
  threads text[] not null default '{}',
  used boolean not null default false,
  updated_at timestamptz not null default now(),
  primary key (notebook_id, tool)
);

create table if not exists core.lean_context (
  notebook_id text primary key check (notebook_id ~ '^[A-Za-z0-9_-]{1,64}$'),
  left_out text[] not null default '{}',
  pending text[] not null default '{}',
  proposed text[] not null default '{}',
  kept text[] not null default '{}',
  -- left_out and pending as they were before the last change; null when there is nothing to undo.
  undo_left_out text[],
  undo_pending text[],
  applied_at timestamptz,
  last_active_at timestamptz,
  updated_at timestamptz not null default now()
);

alter table core.signals drop constraint if exists signals_signal_check;
alter table core.signals add constraint signals_signal_check check (signal in (
  'passed_check', 'failed_check', 'corrected', 'regenerated', 'thumbed_down', 'kept', 'latency', 'cost',
  'pick_held_up', 'pick_overturned', 'cited', 'contradicted', 'tool_ok', 'tool_failed', 'override',
  'stuck', 'spared', 'tokens_saved'
));
