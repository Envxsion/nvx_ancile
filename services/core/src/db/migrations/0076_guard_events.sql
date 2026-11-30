-- C2 (0.2.0): the guard's ledger.
--
-- core.guard_events: one line for every change of level on this computer (memory, disk), every piece of work that
-- waited or resumed because of one, every idle engine session closed early, every stray process Stop was pressed
-- for. Ids, enums, counts and a short label ("Memory backup"): never content, never a path or a command line.
-- Written by guard/ledger.ts; read by the Compute screen's "Recently" line. Nothing depends on it for correctness.
--
-- Additive. Rolling back drops the table.

create table if not exists core.guard_events (
  id text primary key,
  at timestamptz not null default now(),
  resource text not null check (resource in ('memory', 'disk', 'strays')),
  kind text not null check (kind in ('level', 'wait', 'resume', 'closed_early', 'stray_stopped', 'started_anyway')),
  level text check (level is null or char_length(level) <= 16),
  label text check (label is null or char_length(label) <= 120),
  count integer check (count is null or count >= 0)
);

create index if not exists guard_events_at_idx on core.guard_events (at desc);
