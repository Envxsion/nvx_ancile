-- NK2a (0.2.0): reviewing an agent's changes to notes.
--
-- An agent's edit to a note becomes a suggestion by default (a notebook can switch to direct edits), a note an agent
-- makes sits in the notebook's Inbox until you file or keep it, comments can be sent to an agent as one run, and a
-- suggestion made against an older version of a note remembers that version so it can be merged three ways.
--   note_files.inbox           the note is in its notebook's Inbox (also written in the file's front matter, so a
--                              rebuild from the files finds it again)
--   note_suggestions.base_version  the file's commit when the suggestion was made: where a three-way merge starts
--   note_suggestions.field     'body' (the words) or 'title' (the note's title)
--   note_comments.run_id, sent_at  the run a batch of comments was sent to, and when
--   note_settings              how agents' edits to a notebook's notes arrive: 'suggest' (the default) or 'direct'
--
-- Additive: an older Core ignores all of it.

alter table core.note_files add column if not exists inbox boolean not null default false;

alter table core.note_suggestions add column if not exists base_version text;
alter table core.note_suggestions add column if not exists field text not null default 'body'
  check (field in ('body', 'title'));
-- Everything one run suggested, for "accept all from this run" and the run's activity view.
create index if not exists note_suggestions_run_idx on core.note_suggestions ((author ->> 'run_id'));

alter table core.note_comments add column if not exists run_id text;
alter table core.note_comments add column if not exists sent_at timestamptz;
create index if not exists note_comments_run_idx on core.note_comments (run_id) where run_id is not null;

create table if not exists core.note_settings (
  notebook_id text primary key,
  agent_edits text not null default 'suggest' check (agent_edits in ('suggest', 'direct')),
  updated_at timestamptz not null default now()
);
