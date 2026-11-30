-- One project folder per notebook (WS3, docs/notebooks.md "Project folder").
--
-- core.notebook_folders: the folder a notebook works in, on this computer. A table of its own
-- (and not a column or notebooks.settings) because the path means nothing on another computer:
-- it stays out of Sync, exports and `select *` by construction. One row per notebook. Deleting a
-- notebook keeps its row (Restore needs it); the purge removes it (notebooks/purge-plan.ts).
-- Old code ignores the table.
create table if not exists core.notebook_folders (
  notebook_id text primary key references core.notebooks(id),
  path text not null,
  set_at timestamptz not null default now(),
  checked_at timestamptz
);
