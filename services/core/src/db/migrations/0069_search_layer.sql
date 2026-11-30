-- WB2a: the search layer's reliability counts (services/core/src/search/reliability.ts). One row per subject
-- ('engine:<id>' or 'site:<host>') and kind of question: how many of its results were kept (cited and kept, or
-- passed a fact check), contradicted, or only cited, decayed by age when read and written. Counts only: never an
-- address, a query or a page. IL1 reads these later; search.reliability.changed carries the engine rows.
-- Rollback: drop the table; nothing else reads it.
create table if not exists core.search_reliability (
  subject text not null,
  kind text not null check (kind in ('general', 'academic', 'code', 'news', 'reference')),
  kept double precision not null default 0,
  contradicted double precision not null default 0,
  cited double precision not null default 0,
  updated_at timestamptz not null default now(),
  primary key (subject, kind)
);
