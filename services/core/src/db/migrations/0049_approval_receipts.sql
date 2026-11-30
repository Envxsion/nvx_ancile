-- An approval is for one run of one call (docs/permissions.md, "An approval belongs to the call you saw").
--
-- ran_status: what became of the call the approval allowed. 'started' is written just before the tool runs,
--   so a 'started' with nothing after it means the call may have part ran (the process died, or it is still
--   in flight). 'done' and 'failed' follow the tool.
-- ran_at: when the call began.
-- result: what the call returned, kept only when small (permissions/store.ts keepResult), so the same call
--   asked again in the same turn can be answered from it without running again.
-- note_kind: why this question is not the plain first one (changed, lapsed, partial, failed, repeat); the
--   words are in permissions/notes.ts.
-- retry_of: the earlier approval whose try may have half run. The call runs under that approval's
--   idempotency key, so a tool that honours the key does not repeat what already happened.
--
-- All of these are nullable and nothing reads them to decide a yes, so an older Core ignores them. A row from
-- before this migration reads as "never ran" and "no note".
alter table core.approvals add column if not exists ran_status text;
alter table core.approvals add column if not exists ran_at timestamptz;
alter table core.approvals add column if not exists result jsonb;
alter table core.approvals add column if not exists note_kind text;
alter table core.approvals add column if not exists retry_of text;

-- How a retry is found: the same content, approved, that began lately.
create index if not exists approvals_receipt on core.approvals (principal, action, resource, approved_args_hash)
  where ran_status is not null;
