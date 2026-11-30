-- NK1a (0.2.0): notes as files in git, with Postgres as an index over them.
--
-- A note is a markdown file in the notes folder (ANCILE_DATA_DIR/notes, one folder per notebook); core.notes keeps
-- the rows the list and the editor read, and is now also what search reads. These tables hold the rest of the index,
-- all of which can be rebuilt from the files except the comments and suggestions (conversation about a note, not
-- part of it):
--   note_files        where each note's file is, what it held when last read (hash) and its last commit
--   note_edges        every link in every note: one row per link, written from one place (notes/service.ts)
--   note_comments     comments on a note, for the person or for an agent to read
--   note_suggestions  changes proposed to a note and not yet accepted (a suggestion never changes the note)
--   notes_storage     whether notes are kept as files ('files') or were moved back to rows ('rows'), one row
--
-- Additive: an older Core ignores all of it and keeps reading core.notes. The old rows are never removed by the
-- move to files; they are what an older Core still reads.

create table if not exists core.note_files (
  note_id text primary key,
  notebook_id text not null,
  path text not null,
  hash text not null,
  commit_sha text not null,
  tags text[] not null default '{}',
  indexed_at timestamptz not null default now()
);
create index if not exists note_files_notebook_idx on core.note_files (notebook_id);

create table if not exists core.note_edges (
  id bigserial primary key,
  from_note_id text not null,
  notebook_id text not null,
  kind text not null check (kind in ('note', 'thread', 'source', 'task', 'pr')),
  to_id text,
  text text not null,
  excerpt text not null default ''
);
create index if not exists note_edges_from_idx on core.note_edges (from_note_id);
create index if not exists note_edges_to_idx on core.note_edges (to_id) where to_id is not null;
create index if not exists note_edges_title_idx on core.note_edges (notebook_id, lower(text)) where to_id is null and kind = 'note';

create table if not exists core.note_comments (
  id text primary key,
  note_id text not null,
  notebook_id text not null,
  author jsonb not null,
  body text not null,
  anchor text,
  state text not null default 'open' check (state in ('open', 'resolved')),
  created_at timestamptz not null default now(),
  resolved_at timestamptz
);
create index if not exists note_comments_note_idx on core.note_comments (note_id, state);

create table if not exists core.note_suggestions (
  id text primary key,
  note_id text not null,
  notebook_id text not null,
  author jsonb not null,
  find text not null,
  replace text not null,
  reason text not null default '',
  base_revision integer not null,
  state text not null default 'pending' check (state in ('pending', 'accepted', 'dismissed')),
  created_at timestamptz not null default now(),
  decided_at timestamptz
);
create index if not exists note_suggestions_note_idx on core.note_suggestions (note_id, state);

create table if not exists core.notes_storage (
  singleton boolean primary key default true check (singleton),
  mode text not null check (mode in ('rows', 'files')),
  moved_at timestamptz not null default now()
);

-- Search over the notes' title and text (Postgres full text; meaning-based search is a later row).
create index if not exists notes_search_idx on core.notes
  using gin (to_tsvector('simple', title || ' ' || content_md));
