-- AU1: what an automation remembers between runs, apart from its settings: the thread it adds
-- to, the run still waiting for an approval, and a fingerprint of the last answer (for "Only
-- tell me if it changed"). Editing the automation in Admin never clears it.
alter table core.automations add column if not exists state jsonb not null default '{}'::jsonb;
