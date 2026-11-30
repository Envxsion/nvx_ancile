-- IB1b: the transactional outbox between Core and Knowledge (IB1 section 6.2).
--
-- core.bus_outbox is written in the same transaction as the change a message describes, so a crash
-- between "changed" and "told everyone" cannot happen. Core's relay reads it, and Knowledge's
-- (knowledge.bus_outbox, read only), in (txid, seq) order and only below the oldest open
-- transaction, then fans out through the in-process bus. NOTIFY carries no payload: it is a doorbell.
-- Tables only; dropping them loses nothing but undelivered messages.

create sequence if not exists core.bus_outbox_seq;

create table if not exists core.bus_outbox (
  seq          bigint primary key default nextval('core.bus_outbox_seq'),
  -- The writing transaction. A later-committing transaction can hold a lower seq; reading by
  -- (txid, seq) below the oldest open transaction means such a row is never stepped over.
  txid         bigint not null default (pg_current_xact_id()::text::bigint),
  id           text not null unique,
  topic        text not null,
  v            smallint not null,
  key          text,
  -- One row per (topic, key) for a topic that keeps only the latest (merge = latest): a burst is one row.
  collapsing   boolean not null default false,
  scope        jsonb not null default '{}'::jsonb,
  -- Stamped by the bus when the message was written; the relay takes the stricter of this and now.
  privacy      text not null check (privacy in ('private', 'standard')),
  principal    text not null,
  trust        text not null,
  trace_id     text,
  cause        text,
  correlation  text,
  payload      jsonb not null,
  at           timestamptz not null default now()
);
create index if not exists bus_outbox_order on core.bus_outbox (txid, seq);
create unique index if not exists bus_outbox_collapse on core.bus_outbox (topic, key) where collapsing;
create index if not exists bus_outbox_at on core.bus_outbox (at);

-- Where the relay is in each outbox ('relay:core', 'relay:knowledge'), and the newest row pruned from
-- Core's own ('pruned:core'), so a consumer behind it is told it missed something.
create table if not exists core.bus_cursors (
  name        text primary key,
  txid        bigint not null default 0,
  seq         bigint not null default 0,
  updated_at  timestamptz not null default now()
);

-- A durable consumer records each message id it applied, in the same transaction as its effect.
create table if not exists core.bus_inbox (
  consumer    text not null,
  message_id  text not null,
  applied_at  timestamptz not null default now(),
  primary key (consumer, message_id)
);
create index if not exists bus_inbox_applied on core.bus_inbox (applied_at);

-- A message a consumer failed on three times. Health shows it until it is retried or dismissed.
create table if not exists core.bus_parked (
  id          bigserial primary key,
  consumer    text not null,
  message_id  text not null,
  topic       text not null,
  error       text not null,
  attempts    integer not null,
  message     jsonb not null,
  state       text not null default 'parked' check (state in ('parked', 'retried', 'dismissed')),
  parked_at   timestamptz not null default now(),
  unique (consumer, message_id)
);
create index if not exists bus_parked_state on core.bus_parked (state) where state = 'parked';

create table if not exists core.bus_counters (
  name  text primary key,
  n     bigint not null default 0
);
