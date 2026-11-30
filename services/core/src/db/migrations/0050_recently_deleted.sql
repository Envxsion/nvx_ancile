-- Recently deleted (NB2, docs/notebooks.md "Restoring").
--
-- 1. core.notebook_trash: what deleting a notebook removed, so Restore can put it back. One row
--    per deleted notebook, written in the delete transaction and kept until the notebook is
--    purged. `record` holds the notebook's scope row, each thread's limits before and after the
--    notebook's were copied onto it, the context links, image hosts, revoked grants, flows,
--    Claude Code folders and sources. A notebook deleted before this version has no row.
-- 2. core.threads.deleted_from_notebook_id: set on the threads "delete with everything" puts in
--    the Trash. It groups them under their notebook and keeps the daily thread pass from
--    purging them before the notebook is. Cleared when they are restored.
-- 3. core.automations.paused_for: what an automation was paused for ("notebook:<id>"), so
--    restoring that notebook can start exactly those again.
create table if not exists core.notebook_trash (
  notebook_id text primary key references core.notebooks(id),
  workspace_id text not null references core.workspaces(id),
  mode text not null check (mode in ('plain', 'contents')),
  record jsonb not null,
  created_at timestamptz not null default now()
);

alter table core.threads add column if not exists deleted_from_notebook_id text;
create index if not exists threads_deleted_from_notebook
  on core.threads (deleted_from_notebook_id) where deleted_from_notebook_id is not null;

alter table core.automations add column if not exists paused_for text;
