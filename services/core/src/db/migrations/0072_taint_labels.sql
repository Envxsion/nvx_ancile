-- SC3b and SC4 (0.2.0): taint friction, sensitivity labels and the need-to-know check.
-- Every table here can only make a result stricter: nothing in them is ever read as an allow.

-- SC3b item 8: a run (and the thread it is on) that read outside content (a web page, search results,
-- mail, an issue, a tool server's output). Once tainted, what it sends out asks every time, even under a
-- grant. Kept beside the run record so a resumed run reads it back; the thread row carries it to the
-- thread's later runs and to a handoff. ref_id is plain text with no foreign key, like the run ledger:
-- the thread purge deletes both kinds of row. Holds the kind of source and the first action's name,
-- never arguments or content.
create table if not exists core.run_taint (
  kind text not null check (kind in ('run', 'thread')),
  ref_id text not null,
  sources text[] not null default '{}',
  first_action text not null,
  first_at timestamptz not null default now(),
  carried_from text,
  primary key (kind, ref_id)
);

-- SC4: a notebook's sensitivity. Private stays core.notebooks.private (nothing leaves); this row says
-- whether a notebook that is not private is Sensitive, and how its need-to-know check behaves. No row:
-- Normal, with both options off.
create table if not exists core.notebook_labels (
  notebook_id text primary key references core.notebooks(id) on delete cascade,
  sensitive boolean not null default false,
  check_own_text boolean not null default false,
  larger_check boolean not null default false,
  updated_at timestamptz not null default now()
);

-- SC4: each change of a notebook's label is a recorded change (from, to, when).
create table if not exists core.notebook_label_changes (
  id bigserial primary key,
  notebook_id text not null,
  from_label text not null check (from_label in ('normal', 'sensitive', 'private')),
  to_label text not null check (to_label in ('normal', 'sensitive', 'private')),
  at timestamptz not null default now()
);
create index if not exists notebook_label_changes_nb_idx on core.notebook_label_changes (notebook_id, at desc);

-- SC4: labels travel with derived text. A thread that took in a summary or sources from a stricter
-- notebook (a context link, a seeded "ask the agent" thread) is held at that label. thread_id is plain text.
create table if not exists core.label_marks (
  thread_id text primary key,
  label text not null check (label in ('sensitive')),
  from_notebook_id text,
  reason text not null,
  at timestamptz not null default now()
);

-- SC4: the need-to-know decisions. The kinds of detail, the boundary, the verdict and what settled it:
-- never the text, and never a hash of it.
create table if not exists core.need_to_know_log (
  id text primary key,
  at timestamptz not null default now(),
  run_id text,
  thread_id text,
  notebook_id text,
  boundary text not null check (boundary in ('notebook', 'agent', 'handoff', 'outside')),
  verdict text not null check (verdict in ('allow', 'trim', 'ask')),
  rung text not null,
  kinds text[] not null default '{}',
  purpose_given boolean not null default false
);
create index if not exists need_to_know_log_run_idx on core.need_to_know_log (run_id, at);

-- SC4: what a run's outgoing text is for, in the person's words ("No stated purpose: it asks for one").
create table if not exists core.run_purposes (
  run_id text primary key,
  purpose text not null,
  at timestamptz not null default now()
);

-- SC34: why the gate asked (a rule and its sentence) and the need-to-know kinds, kept with the approval.
alter table core.approvals add column if not exists why jsonb;
alter table core.approvals add column if not exists need_to_know jsonb;
