/**
 * ------------------------------------------------------------------
 *  Title    |  The outbox between services
 *  Ref      |  IB1 section 6.2 (IB1b) · bus.ts (IB1a) · docs/events.md
 *  ID       |  contracts
 * ------------------------------------------------------------------
 *  Purpose  |  What Core and Knowledge agree on to tell each other
 *           |  things safely: the doorbell channels, the limits, the
 *           |  one topic that crosses from Core to Knowledge today,
 *           |  and the shapes Health shows for the bus.
 *  How      |  bus.ts spreads OUTBOX_TOPICS into TOPICS (the same way
 *           |  as the search layer), so a topic declared here is a
 *           |  topic like any other. The outbox tables themselves are
 *           |  each service's own (core.bus_outbox, knowledge.bus_outbox).
 *  Note     |  Knowledge's side of the topic table is
 *           |  services/knowledge/ancile_knowledge/bus_topics.json; a
 *           |  Core test holds it to the registry.
 * ------------------------------------------------------------------
 */

import { z } from 'zod';
import type { Topic } from './bus';
import { KnowledgeEmbedConfig } from './knowledge';

/** `NOTIFY` with no payload: a service's outbox has something new. Core's relay listens to both. */
export const OUTBOX_DOORBELL = {
  core: 'ancile_bus_core',
  knowledge: 'ancile_bus_knowledge',
} as const;

/** Most messages an outbox keeps (after merging). Over it, a new message is dropped, counted, and Health says so. */
export const OUTBOX_CAP = 50_000;
/** A consumer tries a message this many times, with backoff, before parking it. */
export const OUTBOX_MAX_ATTEMPTS = 3;
/** Messages the relay reads in one go. */
export const OUTBOX_BATCH = 200;
/** Days a consumer's inbox row (the ids it applied) is kept: as long as the outbox keeps the message. */
export const OUTBOX_INBOX_DAYS = 7;

export const OutboxService = z.enum(['core', 'knowledge']);
export type OutboxService = z.infer<typeof OutboxService>;

/**
 * Core to Knowledge: the meaning-search model was chosen. The whole configuration, latest wins, so a
 * burst of changes while Knowledge is away becomes one. Today Core also pushes it over HTTP at start
 * and after a gap; the outbox is how a change reaches Knowledge once it is running.
 */
const EMBED_CONFIG: Topic<KnowledgeEmbedConfig> = {
  name: 'embed.config.changed',
  kind: 'event',
  v: 1,
  schema: KnowledgeEmbedConfig,
  versions: [
    {
      v: 1,
      schema: KnowledgeEmbedConfig,
      fixtures: [
        {
          primary: {
            model_id: 'local/bge-small-en-v1.5',
            via: 'fastembed',
            provider_model: 'BAAI/bge-small-en-v1.5',
            display_name: 'BGE small',
            dim: 384,
            local: true,
            multilingual: false,
            max_tokens: null,
          },
          local: {
            model_id: 'local/bge-small-en-v1.5',
            via: 'fastembed',
            provider_model: 'BAAI/bge-small-en-v1.5',
            display_name: 'BGE small',
            dim: 384,
            local: true,
            multilingual: false,
            max_tokens: null,
          },
        },
      ],
    },
  ],
  durability: 'durable',
  // Only the latest configuration matters: the outbox keeps one row for this key.
  merge: 'latest',
  content: [],
  publishers: ['core'],
  subscribers: 'session',
  retention_days: 7,
  trust: 'own',
  key: () => 'embed.config',
};

export const OUTBOX_TOPICS = {
  'embed.config.changed': EMBED_CONFIG,
} as const;

/* ---- what Health shows --------------------------------------------------------- */

/** A message a consumer failed on three times. It stays here until the person retries or dismisses it. */
export const ParkedMessage = z.object({
  /** Whose table it is parked in: Core's or Knowledge's. The id is only unique within one. */
  service: OutboxService,
  id: z.number().int().positive(),
  /** Who failed on it, e.g. `relay:knowledge` or `knowledge:embed-config`. */
  consumer: z.string(),
  message_id: z.string(),
  topic: z.string(),
  /** The consumer's own words for why, with no message content. */
  error: z.string(),
  attempts: z.number().int().positive(),
  parked_at: z.string(),
});
export type ParkedMessage = z.infer<typeof ParkedMessage>;

export const OutboxNumbers = z.object({
  service: OutboxService,
  /** Rows now in the outbox. */
  rows: z.number().int().nonnegative(),
  /** Rows the relay has not passed on yet. */
  waiting: z.number().int().nonnegative(),
  cap: z.number().int().positive(),
  /** Messages that did not fit, since this service started counting. */
  dropped: z.number().int().nonnegative(),
  full: z.boolean(),
});
export type OutboxNumbers = z.infer<typeof OutboxNumbers>;

export const BusStatus = z.object({
  outboxes: z.array(OutboxNumbers),
  parked: z.array(ParkedMessage),
});
export type BusStatus = z.infer<typeof BusStatus>;

/** One frame of Core's internal stream to Knowledge (SSE `data:`), after the hello. */
export const OutboxMessage = z.object({
  id: z.string(),
  topic: z.string(),
  v: z.number().int().min(1),
  key: z.string().nullable(),
  scope: z.object({
    notebook: z.string().optional(),
    project: z.string().optional(),
    thread: z.string().optional(),
  }),
  privacy: z.enum(['private', 'standard']),
  principal: z.string(),
  trust: z.string(),
  trace_id: z.string().nullable(),
  cause: z.string().nullable(),
  correlation: z.string().nullable(),
  at: z.string(),
  payload: z.unknown(),
});
export type OutboxMessage = z.infer<typeof OutboxMessage>;
