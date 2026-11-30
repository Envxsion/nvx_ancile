-- CC5 (0.2.0): handoff packs (handoff/store.ts). One row per pack: a dated record of where a thread's work
-- stands (the goal, decisions, open questions, next step, the repository's commit, the sources it leans on),
-- written on request, at a checkpoint or when a thread moves to another engine. `data` is the whole pack
-- as JSON, already passed through the secret check; the columns only find it. thread_id is plain text: the
-- pack is deleted with its thread (the purge plan), and nothing else refers to it.
create table if not exists core.handoff_packs (
  id text primary key,
  workspace_id text not null,
  thread_id text not null,
  trigger text not null,
  written_at timestamptz not null,
  text_hash text not null default '',
  data jsonb not null,
  created_at timestamptz not null default now()
);
create index if not exists handoff_packs_thread_idx on core.handoff_packs (thread_id, written_at desc);
