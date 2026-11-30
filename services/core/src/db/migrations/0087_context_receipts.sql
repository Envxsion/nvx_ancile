-- M11 (0.2.0): the receipt of what went into an answer's context (context-compiler/store.ts). One row per
-- answer. `parts` holds what the compiler wrote for each read of the turn (the notes read first, the notes
-- read for the question, the passages, the task state) as ids, short labels, scores, counts and reasons,
-- never the text of a note or a passage. thread_id and trace_id are plain text: the receipt is deleted with
-- its thread (the purge plan), and the trace is where the rest of the answer's record lives.
create table if not exists core.context_receipts (
  message_id text primary key,
  thread_id text not null,
  trace_id text not null default '',
  parts jsonb not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists context_receipts_thread_idx on core.context_receipts (thread_id);
