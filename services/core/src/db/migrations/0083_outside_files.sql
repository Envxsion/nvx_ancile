-- GH1g (0.2.0), B12: files that came from outside. A clone, a package install and a download leave
-- files that other people wrote; a later run that reads one has taken in outside text (permissions/
-- outsideFiles.ts). The table holds a path, whether it is a folder (everything under it counts) and a
-- short origin ("git clone", "npm install"), never file text. It can only make a result stricter: nothing
-- here is ever read as an allow. No run or thread id is kept, so the purge plan has nothing to clear.
create table if not exists core.outside_files (
  path text primary key,
  tree boolean not null default false,
  origin text not null,
  noted_at timestamptz not null default now()
);
create index if not exists outside_files_noted_idx on core.outside_files (noted_at desc);

-- GH1g (0.2.0), B13: an MCP tool's own readOnlyHint (or its tier meta) is advice until the person has
-- approved a call of that tool once. One row per approved tool: the origin and the action, never
-- arguments or results. A changed tool list or a removed server drops its rows (mcp/trust.ts).
create table if not exists core.mcp_tool_trust (
  key text primary key,
  approved_at timestamptz not null default now()
);

-- GH1g (0.2.0), B19: the person cleared a thread's outside-text mark (permissions/taint.ts clearThread).
-- Each clear is kept: when, the person's reason in their own words, and what the mark was (the kinds of
-- source and the first action's name, never content). Deleted with the thread (the purge plan).
create table if not exists core.taint_clears (
  id text primary key,
  thread_id text not null,
  at timestamptz not null default now(),
  reason text not null,
  sources text[] not null default '{}',
  first_action text not null
);
create index if not exists taint_clears_thread_idx on core.taint_clears (thread_id, at desc);
