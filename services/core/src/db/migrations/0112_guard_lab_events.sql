-- The guard's ledger also keeps what the lab's guards notice.
--
-- core.guard_events was for this computer's memory, disk and strays. Two more lines belong in it, both about the lab
-- (the agent engine) and neither carrying any content: an answer to one of the lab's permission requests that Core
-- never sent ("foreign_answer", label: the reply, such as "once: bash"), and a model call that used the lab's key but
-- named no lab session Core is following, which was refused ("unmatched_call", no label). The Compute screen's
-- "Recently" line reads them with the rest.
--
-- Additive: two enums gain a value. Rolling back removes the lab rows, then puts the two checks back as they were.

alter table core.guard_events drop constraint if exists guard_events_resource_check;
alter table core.guard_events add constraint guard_events_resource_check
  check (resource in ('memory', 'disk', 'strays', 'lab'));

alter table core.guard_events drop constraint if exists guard_events_kind_check;
alter table core.guard_events add constraint guard_events_kind_check
  check (kind in ('level', 'wait', 'resume', 'closed_early', 'stray_stopped', 'started_anyway', 'foreign_answer', 'unmatched_call'));
