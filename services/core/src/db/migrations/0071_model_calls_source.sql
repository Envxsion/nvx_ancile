-- FB1: every model call that is not a chat answer names the payment source that paid for it
-- (claude.plan, claude.credit, key.<provider>, openrouter, engine.<id>, node, local, offline), so a
-- dollar limit on a source ("up to $20 a month") counts what that source spent. Rows from before have
-- no source; they are read as unattributed and never counted against a limit.
alter table core.model_calls add column if not exists source_id text;
create index if not exists model_calls_ws_source_at on core.model_calls (workspace_id, source_id, at)
  where source_id is not null;
