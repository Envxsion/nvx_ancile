-- SC7: Auto mode's ladder. Every permission decision records the rung that decided it (a floor, the
-- read-only list, the run's verdict cache, the decision model, a larger model, your answer...) and the
-- rungs that could not run for it, with why (a private notebook, a model that was down). Old rows keep
-- null and an empty list: the Why view says "not recorded".
alter table core.decisions add column if not exists rung text;
alter table core.decisions add column if not exists unjudged jsonb not null default '[]'::jsonb;

-- The run's verdict cache, kept with the run record (RL1) so a resumed run starts from it. Keyed on the
-- tool, its normalised real arguments and the scope (a hash, never the arguments). An entry carries the
-- fingerprints of the scope and the grants it was made under: when either changes, it no longer holds and
-- is dropped. It never carries authority: a resumed step still goes through permissions/decide.
-- kind: 'allow' (reviewed and allowed), 'ask' (asked you; a later "no" makes it refused for the run),
-- 'input' (the run took in outside text: a web page, a tool's output, a source).
-- Bounded per run (VERDICT_CACHE_MAX, newest kept). run_id is plain text with no foreign key, like the
-- run ledger: a thread or notebook purge deletes these rows by run id.
create table if not exists core.auto_verdicts (
  run_id text not null,
  key text not null,
  kind text not null check (kind in ('allow', 'ask', 'input')),
  rung text not null,
  action text not null,
  -- A short form of what it was on (a path, a command, at most 120 characters), for the decision model's
  -- "earlier in this run" context. Never the arguments.
  what text not null default '',
  scope_fp text not null,
  grants_fp text not null,
  at timestamptz not null default now(),
  primary key (run_id, key)
);
create index if not exists auto_verdicts_run_at_idx on core.auto_verdicts (run_id, at desc);
