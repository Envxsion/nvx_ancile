-- RX1: runs you can trust (HD1 exactly once, RL8 interrupted runs, RL7 the watchdog and approval records).
--
-- 1. core.request_nonces: a request that starts something (a send, a run, a backup) carries a client nonce.
--    The first one with a nonce writes its row before it does anything; a repeat finds the row and gets
--    the first answer back instead of doing it again (http/nonce.ts). `key` is a SHA-256 of the person,
--    the route and the nonce. A row with no `status` is a request still being handled, or one cut off by
--    a restart. Rows are pruned a day after they are made, when the next nonce is written.
-- 2. core.runs.fence: a fencing number. Every claim of a run adds one, and every write the claiming worker
--    makes to the run, its steps and its events names the number it claimed with, so a worker whose lease
--    was taken is refused on write, even by the same process that took it back.
-- 3. core.runs.interruption: why and when an interrupted run stopped, and what it had already caused.
-- 4. core.runs.stalled_at, stall_wait_until: the watchdog's mark, and a "Wait" the person chose.
-- 5. core.runs.status gains 'interrupted'.
-- 6. core.approval_records: one append-only record for every answer to an approval, with who, what (the
--    hash of the arguments, never the arguments), when and from which surface. Written in the same
--    statement as the answer (permissions/store.ts resolveApproval).
--
-- Everything is additive. An older Core ignores the new columns and tables; a run it finds 'interrupted'
-- it would not know how to treat, so a downgrade first moves such runs back to 'queued' (migrations do
-- not run backwards).
create table if not exists core.request_nonces (
  key text primary key,
  route text not null,
  status integer,
  content_type text,
  body text,
  created_at timestamptz not null default now(),
  done_at timestamptz
);
create index if not exists request_nonces_created on core.request_nonces (created_at);

alter table core.runs add column if not exists fence bigint not null default 0;
alter table core.runs add column if not exists interruption jsonb;
alter table core.runs add column if not exists stalled_at timestamptz;
alter table core.runs add column if not exists stall_wait_until timestamptz;

alter table core.runs drop constraint if exists runs_status_check;
alter table core.runs add constraint runs_status_check
  check (status in ('queued','running','waiting_approval','waiting_compute','interrupted','succeeded','failed','cancelled'));

create table if not exists core.approval_records (
  id text primary key,
  approval_id text not null,
  run_id text not null,
  thread_id text,
  decision text not null check (decision in ('approved','denied','expired','cancelled')),
  decided_by text,
  surface text not null,
  tool text not null,
  action text not null,
  resource text not null,
  tier text not null,
  args_hash text,
  approved_args_hash text,
  scope text,
  at timestamptz not null default now()
);
create unique index if not exists approval_records_one_per_approval on core.approval_records (approval_id);
create index if not exists approval_records_run on core.approval_records (run_id, at);
create index if not exists approval_records_at on core.approval_records (at desc);

-- Append-only: a record is never changed or removed. The one exception is a thread purge, which clears
-- thread_id (the record outlives the thread, as the approval does; threads/purge-plan.ts).
create or replace function core.approval_records_guard() returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'approval records are never removed';
  end if;
  if new.id is distinct from old.id or new.approval_id is distinct from old.approval_id
     or new.run_id is distinct from old.run_id or new.decision is distinct from old.decision
     or new.decided_by is distinct from old.decided_by or new.surface is distinct from old.surface
     or new.tool is distinct from old.tool or new.action is distinct from old.action
     or new.resource is distinct from old.resource or new.tier is distinct from old.tier
     or new.args_hash is distinct from old.args_hash
     or new.approved_args_hash is distinct from old.approved_args_hash
     or new.scope is distinct from old.scope or new.at is distinct from old.at
     or (new.thread_id is not null and new.thread_id is distinct from old.thread_id) then
    raise exception 'approval records are never changed';
  end if;
  return new;
end;
$$;
drop trigger if exists approval_records_guard on core.approval_records;
create trigger approval_records_guard before update or delete on core.approval_records
  for each row execute function core.approval_records_guard();
