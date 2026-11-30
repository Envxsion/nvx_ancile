-- GH1f: "Use my stored keys for this tool", for engines that use several providers (goose, OpenCode).
-- core.engine_state.stored_keys: the saved keys (credential ids such as 'openrouter', never a value) the person chose to
-- hand to this engine's own process, in the order they chose them (goose takes its provider from the first). An empty
-- list is the default: nothing is handed over. The keys themselves stay in the encrypted secret store and are read only
-- at the moment the engine's process starts. An engine with one provider keeps using stored_key (0079).
alter table core.engine_state add column if not exists stored_keys jsonb not null default '[]'::jsonb;
