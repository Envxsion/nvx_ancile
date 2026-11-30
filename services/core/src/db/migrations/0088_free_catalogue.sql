-- FR1 (0.2.0): the free catalogue (spec FR1).
--
-- free_offers keeps every free offer the daily check has seen, one row per offer id: a model OpenRouter or
-- models.dev prices at zero, a provider's free tier from our table, a model on this computer, a plan you
-- already pay for. `data` is the offer itself (limits, data terms, status, the terms the person last
-- looked at); first_seen and last_seen are columns so an offer that vanished can be dropped after 30 days
-- in one query. Only public facts about public offers are stored: no prompt, key or content, so there is
-- nothing for the purge plan to clear.
create table if not exists core.free_offers (
  id text primary key,
  provider text not null,
  data jsonb not null,
  first_seen timestamptz not null default now(),
  last_seen timestamptz not null default now()
);
create index if not exists free_offers_provider on core.free_offers (provider);
create index if not exists free_offers_last_seen on core.free_offers (last_seen);
