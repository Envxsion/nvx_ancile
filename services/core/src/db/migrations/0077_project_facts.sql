-- RF1b (0.2.0): project facts as lessons.
--
-- core.project_facts: per notebook, what threads found out about the project (a command that runs its tests,
-- a tool it needs): the sentence, the check Ancile can run again, which threads it held in or failed in (ids
-- and file paths only), and where it stands (watching, proposed, retired). One JSON document per fact, written
-- whole. Facts are screened for anything that looks like a secret before they are kept (efficiency/facts.ts).
--
-- Additive: an older Core ignores the table. Rolling back drops it; the lessons themselves live in memory.

create table if not exists core.project_facts (
  notebook_id text not null check (notebook_id ~ '^[A-Za-z0-9_-]{1,64}$'),
  fact_key text not null check (char_length(fact_key) between 1 and 200),
  doc jsonb not null,
  updated_at timestamptz not null default now(),
  primary key (notebook_id, fact_key)
);
