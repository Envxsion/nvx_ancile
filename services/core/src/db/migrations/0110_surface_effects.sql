-- DI3f (0.2.0): what a person's press on a schedule or memory surface made. A model proposes; only the person's
-- press makes the automation or keeps the line, and this row is the durable record that it did, so a reload shows
-- "Created" or "Kept" and a second press cannot make a second one. `ref` is the automation id or the memory
-- proposal id; `detail` holds what the card shows (the title, the commit, the line it replaced), never a secret.
-- `state`: working (a press is in flight), done, conflict (a memory line disagrees with one kept: waiting for the
-- person to choose), declined (Not now), undone. One row for each surface; it goes with the surface.
create table if not exists core.surface_effects (
  surface_id text primary key references core.surfaces (id) on delete cascade,
  workspace_id text not null,
  kind text not null,
  state text not null,
  ref text,
  detail jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
