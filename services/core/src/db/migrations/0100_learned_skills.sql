-- M13a (0.2.0): learned skills, proposed after the same kind of task went well twice, reviewed by a person,
-- and offered to agents only once published (spec M13a).
--
-- skill_sightings: one row per run a person said went well (the run id is unique, so one run counts once),
-- with how it was described: the label (a few words about the task), the tools and the steps. Descriptions
-- pass the secret cleaner before they are written. A private notebook's sightings never leave its notebook.
-- skills: the proposal and then the published skill. `rev` goes up with each change to its words; `edited` says
-- a person changed them (an agent's patch never touches it again); `last_used_at` is the last time an agent
-- read it, so the least recently used unedited skill is the one a full notebook gives up.
-- skill_patches: an agent's proposed change to a published skill: the exact old passage, the new one and the
-- revision it read. Nothing applies until a person says so.

create table if not exists core.skills (
  id text primary key,
  workspace_id text not null,
  notebook_id text not null,
  name text not null,
  label text not null,
  steps jsonb not null,
  tools text[] not null default '{}',
  checks jsonb not null default '[]',
  state text not null check (state in ('proposed', 'published', 'rejected')),
  rev integer not null default 1,
  edited boolean not null default false,
  runs text[] not null default '{}',
  created_at timestamptz not null default now(),
  published_at timestamptz,
  last_used_at timestamptz,
  updated_at timestamptz not null default now()
);
create index if not exists skills_notebook on core.skills (notebook_id, state);

create table if not exists core.skill_sightings (
  id text primary key,
  workspace_id text not null,
  notebook_id text not null,
  run_id text not null unique,
  reason text not null check (reason in ('rated_well')),
  label text not null,
  steps jsonb not null,
  tools text[] not null default '{}',
  checks jsonb not null default '[]',
  described_by text not null check (described_by in ('model', 'code')),
  skill_id text references core.skills (id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists skill_sightings_notebook on core.skill_sightings (notebook_id, created_at desc);

create table if not exists core.skill_patches (
  id text primary key,
  skill_id text not null references core.skills (id) on delete cascade,
  base_rev integer not null,
  old_text text not null,
  new_text text not null,
  run_id text,
  state text not null check (state in ('pending', 'applied', 'rejected')),
  cleaned boolean not null default false,
  created_at timestamptz not null default now(),
  decided_at timestamptz
);
create index if not exists skill_patches_skill on core.skill_patches (skill_id, state);
