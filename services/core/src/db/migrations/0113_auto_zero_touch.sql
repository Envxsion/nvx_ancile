-- AZ1: zero-touch Auto. Where Auto would once have asked, it now settles the call itself: it does the step
-- (acted), takes the safe choice (declined) or refuses a hard stop (refused). The decision log keeps which,
-- a sentence of why (never the arguments), and whether the run's Undo can still put the step back, so the
-- morning summary can list them. Old rows keep null.
alter table core.decisions add column if not exists az text check (az is null or az in ('acted', 'declined', 'refused'));
alter table core.decisions add column if not exists note text check (note is null or char_length(note) <= 400);
alter table core.decisions add column if not exists undoable boolean not null default false;
create index if not exists decisions_az_at_idx on core.decisions (at desc) where az is not null;