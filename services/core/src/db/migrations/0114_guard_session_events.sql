-- The guard's ledger also keeps who was paired with this install.
--
-- core.guard_events took the lab's two lines in 0112. Three more belong in it, all about who may act as the owner
-- and none carrying any secret: a browser was paired ("paired", label: its name), a browser was taken off the list
-- ("unpaired", label: its name), and a cookie made the old way, from the install key, was refused ("old_cookie",
-- count: how many came in that minute). The resource is "session". The Compute screen's "Recently" line reads them
-- with the rest.
--
-- Additive: two enums gain values. Rolling back removes the session rows, then puts the two checks back as they were.

alter table core.guard_events drop constraint if exists guard_events_resource_check;
alter table core.guard_events add constraint guard_events_resource_check
  check (resource in ('memory', 'disk', 'strays', 'lab', 'session'));

alter table core.guard_events drop constraint if exists guard_events_kind_check;
alter table core.guard_events add constraint guard_events_kind_check
  check (kind in ('level', 'wait', 'resume', 'closed_early', 'stray_stopped', 'started_anyway', 'foreign_answer', 'unmatched_call', 'paired', 'unpaired', 'old_cookie'));
