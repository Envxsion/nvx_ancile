-- GH1d: "Use my stored key for this tool".
-- core.engine_state.stored_key: which saved key (a credential id such as 'google', never a value) the person chose to
-- hand to this engine's own process. Null is the default: nothing is handed over. The key itself stays in the
-- encrypted secret store and is read only at the moment the engine's process starts.
alter table core.engine_state add column if not exists stored_key text;
