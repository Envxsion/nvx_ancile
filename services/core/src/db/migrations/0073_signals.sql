-- IL1a (0.2.0): the signal layer. What NVX Ancile learns about each model, decision model, source,
-- tool and connector, as decayed counts and sums. Aggregates only: every text column is an id, a
-- closed word or a task kind, held to its shape by a CHECK, so no column can hold message text
-- (test/signals/no-text.test.ts reads this file to prove it).

-- core.model_stats is retired: it was created in 0000 with thumbs and fact-check columns and never had
-- a producer or a reader. core.signals replaces it.
drop table if exists core.model_stats;

-- One row per scope ('global' or a notebook id), subject, task kind and signal. `value` is the decayed
-- count (or, for latency and cost, the decayed sum) as of `updated_at`; `n` is the decayed number of
-- measurements behind a sum. `day` and `day_count` hold today's raw count for the daily cap.
create table if not exists core.signals (
  scope text not null check (scope ~ '^[A-Za-z0-9_-]{1,64}$'),
  subject_kind text not null check (subject_kind in ('model', 'decision_model', 'source', 'tool', 'connector')),
  subject text not null check (subject ~ '^[A-Za-z0-9._:/@+-]{1,160}$'),
  task text not null check (task ~ '^[a-z_]{1,40}(\.[a-z_]{1,40}){0,3}$'),
  signal text not null check (signal in (
    'passed_check', 'failed_check', 'corrected', 'regenerated', 'thumbed_down', 'kept', 'latency', 'cost',
    'pick_held_up', 'pick_overturned', 'cited', 'contradicted', 'tool_ok', 'tool_failed', 'override'
  )),
  value double precision not null default 0 check (value >= 0),
  n double precision not null default 0 check (n >= 0),
  updated_at timestamptz not null default now(),
  day date not null default current_date,
  day_count integer not null default 0 check (day_count >= 0),
  primary key (scope, subject_kind, subject, task, signal)
);

create index if not exists signals_subject_idx on core.signals (subject_kind, subject);

-- When a subject's record last started again: the person pressed Reset, or the model watch saw the
-- model change under its id (drift). Kept so Settings and the Why panel can say so.
create table if not exists core.signal_resets (
  scope text not null check (scope ~ '^[A-Za-z0-9_-]{1,64}$'),
  subject_kind text not null check (subject_kind in ('model', 'decision_model', 'source', 'tool', 'connector')),
  subject text not null check (subject ~ '^[A-Za-z0-9._:/@+-]{1,160}$'),
  reason text not null check (reason in ('person', 'drift')),
  at timestamptz not null default now(),
  primary key (scope, subject_kind, subject)
);
