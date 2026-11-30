-- EH1a: engines over the Agent Client Protocol.
-- 1. core.runs.kind also allows 'engine': one turn answered by an engine such as DeepSeek Harness.
-- 2. core.engine_state: what the person decided about each engine. Only their choices live here:
--    "Use anyway" for an engine whose maker's terms forbid other apps (or the one-time confirmation for
--    unclear terms), and the version Ancile installed. Never a sign-in, a key or a token: the engine
--    keeps its own.
alter table core.runs drop constraint if exists runs_kind_check;
alter table core.runs add constraint runs_kind_check
  check (kind in ('chat_turn','agent','research','factcheck','automation','diagnostic','flow_try','claude_code','compute','extension','engine'));

create table if not exists core.engine_state (
  workspace_id text not null references core.workspaces(id),
  engine_id text not null,
  terms_accepted_at timestamptz,
  -- the vendor's words that were shown when the person accepted, kept so the choice can be traced
  terms_words text,
  -- the version Ancile installed, so a changed install is noticed
  installed_by_ancile text,
  updated_at timestamptz not null default now(),
  primary key (workspace_id, engine_id)
);
