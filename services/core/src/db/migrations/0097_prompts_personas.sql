-- W3 (0.2.0): the prompt library, personas and saved transformations (spec W3).
--
-- saved_prompts holds two kinds in one table: a prompt the composer's "/" menu offers (with {{variables}}), and
-- a transformation (a prompt that runs on a source, with an optional model and an "apply to new sources" flag).
-- notebook_id null means the whole workspace; otherwise only that notebook sees it. `variables` is derived from
-- `body` on every write so a listing needs no parsing.
-- saved_personas are a short prompt (0000 has an older, unused core.personas of another shape; it is left alone), an optional model and an optional tool preset, per notebook or workspace-wide.
-- Both are the person's own writing, kept here and not in git: nothing a tool or a source wrote ever lands in
-- them (they are saved only by a person's own request).

create table if not exists core.saved_prompts (
  id text primary key,
  workspace_id text not null,
  kind text not null check (kind in ('prompt', 'transformation')),
  name text not null,
  body text not null,
  notebook_id text,
  model text,
  apply_to_new_sources boolean not null default false,
  variables text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
-- One name per kind in each place (the workspace, or one notebook), compared without case.
create unique index if not exists saved_prompts_name
  on core.saved_prompts (workspace_id, kind, coalesce(notebook_id, ''), lower(name));
create index if not exists saved_prompts_notebook on core.saved_prompts (notebook_id) where notebook_id is not null;
create index if not exists saved_prompts_apply on core.saved_prompts (workspace_id)
  where kind = 'transformation' and apply_to_new_sources;

create table if not exists core.saved_personas (
  id text primary key,
  workspace_id text not null,
  name text not null,
  prompt text not null,
  notebook_id text,
  model text,
  tool_preset text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists saved_personas_name
  on core.saved_personas (workspace_id, coalesce(notebook_id, ''), lower(name));
create index if not exists saved_personas_notebook on core.saved_personas (notebook_id) where notebook_id is not null;
