-- W2: tags on threads, and bookmarks on single answers.
--
-- core.threads.tags holds the thread's tags as typed (contracts/tags.ts cleans them: no blanks, no
-- repeats that differ only in case). Setting tags never touches updated_at, so tagging does not
-- reorder the rail; tagged_at says when they last changed, for sync (Y4) to carry them.
-- core.answer_bookmarks is one bookmark per answer: a way back to it from Ctrl+K, with an optional
-- note. It goes with its thread when the Trash purge removes it (purge-plan.ts), and a bookmark on
-- a message that was deleted, or in a thread in the Trash, is left out of every list.
alter table core.threads add column if not exists tags text[] not null default '{}';
alter table core.threads add column if not exists tagged_at timestamptz;
create index if not exists threads_tags on core.threads using gin (tags);

create table if not exists core.answer_bookmarks (
  id text primary key,
  workspace_id text not null references core.workspaces(id),
  thread_id text not null references core.threads(id) on delete cascade,
  message_id text not null references core.messages(id) on delete cascade,
  note text,
  created_at timestamptz not null default now(),
  unique (message_id)
);
create index if not exists answer_bookmarks_ws on core.answer_bookmarks (workspace_id, created_at desc);
