-- DI3e (0.2.0): the plan a run keeps true as it works. A plan surface is stored once (core.surfaces, never edited);
-- how far each step has got lives here, one row for each plan: which step is waiting, doing, done, skipped or failed,
-- the run's one line about it, and the files written while it was in progress (relative paths, never their text).
-- `state` is small JSON written whole under the row's lock; `rev` goes up with every write so a reader can tell that
-- it moved. The row goes with its surface (and so with its thread or notebook) by the foreign key.
create table if not exists core.surface_progress (
  surface_id text primary key references core.surfaces(id) on delete cascade,
  state jsonb not null,
  rev integer not null default 0,
  updated_at timestamptz not null default now()
);
