-- NK2b (0.2.0): a notebook's notes as a source.
--
-- Which turns may read a notebook's notes as passages (cited as "Note title, ¶3"):
--   own     the turns in this notebook (the default)
--   linked  also the notebooks that link this one through a context link
--   off     none
-- A private notebook's notes are never given to a model that is not on this computer, whatever this says.
--
-- Additive: an older Core ignores the column.

alter table core.note_settings add column if not exists context text not null default 'own'
  check (context in ('own', 'linked', 'off'));
