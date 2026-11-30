-- AM1 (0.2.0): agent mail. One row per message one thread's agent sends another thread (docs/design-notes/agent-mail.md),
-- written in the same transaction as the outbox event `thread.mail.sent`. The message waits here until the recipient's
-- next turn reads it (state `waiting`, then `delivered`); a message to a thread that was deleted first comes back to the
-- sender (`returned`). A `notice` is NVX Ancile's own line (a loop was stopped), never an agent's words.
--
-- Plain text ids and no foreign keys, as the other bus-adjacent tables: a thread's rows go with the thread
-- (threads/purge-plan.ts). `send_key` is the tool call's idempotency key: a retry finds the row it made and writes
-- no second one. `delivered_run_id` is the run whose context took the message, so a run that starts again after a
-- crash reads the same messages and no others. `private` is true when either end keeps its data on this computer,
-- and also when that could not be told (any doubt counts as private).
create table if not exists core.thread_mail (
  id text primary key,
  workspace_id text not null,
  kind text not null default 'mail' check (kind in ('mail', 'notice')),
  from_thread_id text,
  from_title text not null default '',
  from_notebook_id text,
  from_notebook_title text,
  to_thread_id text not null,
  to_title text not null default '',
  to_notebook_id text,
  text text not null,
  ref text,
  send_key text,
  sent_at timestamptz not null default now(),
  state text not null default 'waiting' check (state in ('waiting', 'delivered', 'returned')),
  delivered_at timestamptz,
  delivered_run_id text,
  delivered_message_id text,
  returned_at timestamptz,
  returned_run_id text,
  returned_message_id text,
  returned_reason text check (returned_reason in ('thread_deleted')),
  private boolean not null default true
);
create unique index if not exists thread_mail_send_key on core.thread_mail (send_key) where send_key is not null;
create index if not exists thread_mail_to on core.thread_mail (to_thread_id, state, sent_at, id);
create index if not exists thread_mail_from on core.thread_mail (from_thread_id, sent_at desc);
