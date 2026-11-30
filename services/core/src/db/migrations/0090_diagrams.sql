-- DI1 (0.2.0): checked diagrams. A diagram a model sent through diagram_emit (and that Core's checker passed)
-- is kept so an answer's block can refer to it by id. The spec is the small typed format of
-- packages/contracts/src/diagram.ts: node and link text, never a file's contents. `nudges` holds the offsets a
-- person dragged nodes by, so the next look is the one they left. `private` is set when the thread's scope keeps
-- its data on this computer: nothing about such a diagram goes to a cloud model. Deleted with the thread
-- (the purge plan); thread_id is plain text.
create table if not exists core.diagrams (
  id text primary key,
  workspace_id text not null,
  thread_id text,
  notebook_id text,
  run_id text,
  source text not null default 'model',
  private boolean not null default false,
  spec jsonb not null,
  nudges jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists diagrams_thread_idx on core.diagrams (thread_id, created_at desc);
