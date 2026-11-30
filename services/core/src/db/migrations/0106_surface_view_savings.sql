-- DI3 part B (0.2.0): what a surface that names a view saved. A model that writes {"view":"usage.spend",...} sends about
-- 35 tokens where a table of the same rows would have cost hundreds; each such surface notes the difference here, by
-- view and day, so RF1 can say "tokens saved" with a measured number rather than an estimate in a design page.
-- Counts only: a view's name, a day and two sums. No row, no title, no thread id, so nothing here needs the purge plan.
create table if not exists core.surface_view_savings (
  workspace_id text not null,
  view text not null,
  day date not null,
  surfaces integer not null default 0,
  tokens_saved bigint not null default 0,
  primary key (workspace_id, view, day)
);
