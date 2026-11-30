-- RP2b (0.2.0): the folders a notebook can reach, beside its one project folder
-- (spec RP2b).
--
-- notebook_links: a linked folder, read only or read and write. The path is device-only: it is read by the
--   gate and the file tools and never put in a log line, an event or a Sync record.
-- reach_offers: one proposed link waiting for a yes, and its answer. `how` records what the tier did with it
--   (a card, linked read only on its own, a second ask for a write, or linked with a snapshot taken first).
-- reach_answers: how many times the person said yes or no to one pattern of offer in one notebook. Two yes
--   answers in a row stop the asking; two no answers stop the offering. Kept per notebook, so a private
--   notebook's answers never reach another.

create table if not exists core.notebook_links (
  id text primary key,
  notebook_id text not null,
  path text not null,
  label text not null,
  mode text not null check (mode in ('read', 'write')),
  origin text not null check (origin in ('drag', 'claude_code', 'message', 'code', 'download', 'blocked', 'manual')),
  created_at timestamptz not null default now(),
  unique (notebook_id, path)
);
create index if not exists notebook_links_notebook_idx on core.notebook_links (notebook_id);

create table if not exists core.reach_offers (
  id text primary key,
  notebook_id text not null,
  thread_id text,
  path text not null,
  label text not null,
  mode text not null check (mode in ('read', 'write')),
  origin text not null check (origin in ('drag', 'claude_code', 'message', 'code', 'download', 'blocked', 'manual')),
  reason text not null,
  how text not null check (how in ('card', 'linked_read', 'ask_write', 'linked_write')),
  state text not null check (state in ('offered', 'linked', 'declined')),
  created_at timestamptz not null default now(),
  answered_at timestamptz
);
create index if not exists reach_offers_notebook_idx on core.reach_offers (notebook_id, state);

create table if not exists core.reach_answers (
  notebook_id text not null,
  pattern text not null,
  yes integer not null default 0,
  no integer not null default 0,
  updated_at timestamptz not null default now(),
  primary key (notebook_id, pattern)
);
