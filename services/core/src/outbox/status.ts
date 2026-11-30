/**
 * ------------------------------------------------------------------
 *  Title    |  The message bus in Health
 *  Ref      |  IB1 section 6.2 (Health entries for parked messages)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  One Health entry, "Message bus": quiet while nothing
 *           |  is set aside and both outboxes have room; when a
 *           |  message was parked, or an outbox is full, it says what
 *           |  happened and what to do.
 *  How      |  Numbers come from the tables (Core's and, read only,
 *           |  Knowledge's) and from Knowledge's own status for what
 *           |  only it knows (its dropped count and its parked
 *           |  messages). A Knowledge that does not answer leaves its
 *           |  half out; the Knowledge entry already says it is away.
 * ------------------------------------------------------------------
 */

import {
  type BusStatus,
  OUTBOX_CAP,
  type OutboxNumbers,
  type OutboxService,
  type ParkedMessage,
} from '@nvx/contracts';
import type { Sql } from 'postgres';
import type { Probe } from '../health/supervisor';
import type { KnowledgeClient } from '../knowledge/client';
import type { OutboxRelay } from './relay';
import { counter, countOutbox, isFull, listParked } from './store';

export interface StatusDeps {
  sql: Sql;
  relay: Pick<OutboxRelay, 'cursor'>;
  kn?: Pick<KnowledgeClient, 'get'>;
  cap?: number;
}

export async function busStatus(deps: StatusDeps): Promise<BusStatus> {
  const cap = deps.cap ?? OUTBOX_CAP;
  const outboxes: OutboxNumbers[] = [];
  const parked: ParkedMessage[] = [];
  const theirs = await deps.kn?.get<Partial<BusStatus>>('/bus/status').catch(() => null);
  for (const service of ['core', 'knowledge'] as const satisfies readonly OutboxService[]) {
    const n = await countOutbox(deps.sql, service, deps.relay.cursor(service));
    const dropped =
      service === 'core'
        ? await counter(deps.sql, 'dropped:core')
        : (theirs?.outboxes?.find((o) => o.service === 'knowledge')?.dropped ?? 0);
    outboxes.push({ service, rows: n.rows, waiting: n.waiting, cap, dropped, full: isFull(n.rows, cap) });
  }
  for (const p of await listParked(deps.sql))
    parked.push({
      service: 'core',
      id: Number(p.id),
      consumer: p.consumer,
      message_id: p.message_id,
      topic: p.topic,
      error: p.error,
      attempts: p.attempts,
      parked_at: new Date(p.parked_at).toISOString(),
    });
  parked.push(...(theirs?.parked ?? []).filter((p) => p.service === 'knowledge'));
  return { outboxes, parked };
}

const SERVICE_WORD: Record<OutboxService, string> = { core: 'Core', knowledge: 'Knowledge' };

/** What Health says, or null when all is well. */
export function describeBus(status: BusStatus): string | null {
  const full = status.outboxes.filter((o) => o.full);
  if (full.length)
    return `The ${full.map((o) => SERVICE_WORD[o.service]).join(' and ')} outbox is full, so new messages are being dropped. Nothing you saved is lost.`;
  if (status.parked.length)
    return status.parked.length === 1
      ? 'One message could not be applied and was set aside.'
      : `${status.parked.length} messages could not be applied and were set aside.`;
  return null;
}

export function busProbe(deps: StatusDeps): Probe {
  return {
    service: 'bus',
    remediation:
      'Open Settings → Health, then retry the message that was set aside, or dismiss it. If an outbox is full, restart the service that is not reading it.',
    check: async () => {
      const said = describeBus(await busStatus(deps));
      if (said) throw new Error(said);
    },
  };
}
