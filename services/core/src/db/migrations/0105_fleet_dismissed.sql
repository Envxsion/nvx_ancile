-- AB1 (0.2.0): the agents board. Done is per viewer: pressing Dismiss clears a finished run for the person who pressed
-- it and for no one else. One row per (viewer, run); `viewer` is the principal's user id (the one owner in the free
-- build, each member in Teams). Ids only: no title, no prompt, nothing from a notebook. Rows older than 30 days are
-- removed when someone dismisses (the board shows Done for 14 days at most). `run_id` is plain text: a run's rows go
-- when the ledger's do, and a dismissal of a run that no longer exists is harmless.
create table if not exists core.fleet_dismissed (
  workspace_id text not null,
  viewer text not null,
  run_id text not null,
  dismissed_at timestamptz not null default now(),
  primary key (workspace_id, viewer, run_id)
);
create index if not exists fleet_dismissed_age_idx on core.fleet_dismissed (workspace_id, dismissed_at);
