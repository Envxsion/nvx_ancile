-- NB3: notes never overwrite newer text.
--
-- core.notes.revision counts the saves of a note's words (title or text), from 1. A write names the
-- revision it was made from and is applied only if that is still the current one (a compare and set in
-- one statement), so two editors, or a person and an agent, cannot overwrite each other. Pinning is not
-- words and does not change it. Old code ignores the column; every existing note starts at 1.
alter table core.notes add column if not exists revision integer not null default 1;
