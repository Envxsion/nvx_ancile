/**
 * ------------------------------------------------------------------
 *  Title    |  One rule model for caps and schedules
 *  Ref      |  DESIGN.md §7.4 · 0.2.0 row C2 · controller.ts (Rule)
 *  ID       |  contracts
 * ------------------------------------------------------------------
 *  Purpose  |  Cost caps, schedules and idle timeouts are three kinds
 *           |  of the Controller's stored rule. The Compute screen
 *           |  reads them through one shape, so it can say what each
 *           |  does, who it applies to, and which of two caps that
 *           |  disagree wins.
 *  How      |  `readRules` flattens stored rules into lines;
 *           |  `capWinners` names, per node, the cap that decides and
 *           |  the ones it overrides; `scheduleClashes` finds a start
 *           |  and a stop at the same time on the same node. The
 *           |  Controller keeps storing rules as before (its own
 *           |  schema), so nothing is migrated: this is a reading.
 *  Note     |  Pure. Pro's Groups and Schedules tabs read the same
 *           |  lines: TODO(phase-6): Pro seam.
 * ------------------------------------------------------------------
 */

import type { Rule } from './controller';

export type RuleFamily = 'cap' | 'schedule' | 'idle';

export interface RuleLine {
  id: string;
  family: RuleFamily;
  enabled: boolean;
  /** Node ids, or every node. */
  nodes: string[] | '*';
  /** What happens: stop_nodes, block_routing, notify_only, start, stop, restart, terminate or stop_idle. */
  effect: string;
  /** Monthly dollars for a cap; idle minutes for an idle rule; null for a schedule. */
  limit: number | null;
  /** A schedule's cron, time zone and days. */
  when: { cron: string; tz: string; weekdays: string[] | null } | null;
}

export function readRules(rules: readonly Rule[]): RuleLine[] {
  return rules.map((r): RuleLine => {
    if (r.kind === 'cost_cap')
      return {
        id: r.id,
        family: 'cap',
        enabled: r.enabled,
        nodes: r.config.node_ids ?? '*',
        effect: r.config.on_reach,
        limit: r.config.monthly_usd,
        when: null,
      };
    if (r.kind === 'idle_timeout')
      return {
        id: r.id,
        family: 'idle',
        enabled: r.enabled,
        nodes: r.config.node_ids,
        effect: 'stop_idle',
        limit: r.config.idle_minutes,
        when: null,
      };
    return {
      id: r.id,
      family: 'schedule',
      enabled: r.enabled,
      nodes: r.config.node_ids,
      effect: r.config.action,
      limit: null,
      when: { cron: r.config.cron, tz: r.config.tz, weekdays: r.config.weekdays ?? null },
    };
  });
}

const covers = (nodes: string[] | '*', id: string) => nodes === '*' || nodes.includes(id);

/** How hard a cap acts: blocking routing is the strictest, then stopping, then only telling you. */
const STRICT: Record<string, number> = { block_routing: 3, stop_nodes: 2, notify_only: 1 };

export interface CapWinner {
  winner: RuleLine;
  /** Caps that also cover this node and lose, with the reason in words. */
  overridden: { rule: RuleLine; why: string }[];
}

/**
 * Per node, the cap that decides. The lowest monthly limit is reached first, so it wins; when two limits are
 * equal the stricter effect wins. A cap that covers the node and loses says why.
 */
export function capWinners(lines: readonly RuleLine[], nodeIds: readonly string[]): Map<string, CapWinner> {
  const caps = lines.filter((l) => l.family === 'cap' && l.enabled && l.limit !== null);
  const out = new Map<string, CapWinner>();
  for (const id of nodeIds) {
    const here = caps.filter((c) => covers(c.nodes, id));
    if (!here.length) continue;
    const sorted = [...here].sort(
      (a, b) => (a.limit ?? 0) - (b.limit ?? 0) || (STRICT[b.effect] ?? 0) - (STRICT[a.effect] ?? 0),
    );
    const [winner, ...rest] = sorted;
    if (!winner) continue;
    out.set(id, {
      winner,
      overridden: rest.map((rule) => ({
        rule,
        why:
          rule.limit === winner.limit
            ? 'The same amount, and the other cap acts more strictly.'
            : 'It is reached later than the cap above it.',
      })),
    });
  }
  return out;
}

/** Two enabled schedules that start and stop the same node at the same time on a shared day. */
export function scheduleClashes(lines: readonly RuleLine[]): [RuleLine, RuleLine][] {
  const s = lines.filter((l) => l.family === 'schedule' && l.enabled && l.when);
  const out: [RuleLine, RuleLine][] = [];
  for (let i = 0; i < s.length; i++)
    for (let j = i + 1; j < s.length; j++) {
      const a = s[i] as RuleLine;
      const b = s[j] as RuleLine;
      if (a.effect === b.effect || !a.when || !b.when) continue;
      if (a.when.cron !== b.when.cron || a.when.tz !== b.when.tz) continue;
      const shareNode =
        a.nodes === '*' ||
        b.nodes === '*' ||
        (a.nodes as string[]).some((n) => (b.nodes as string[]).includes(n));
      const da = a.when.weekdays;
      const db = b.when.weekdays;
      const shareDay = !da || !db || da.some((d) => db.includes(d));
      if (shareNode && shareDay) out.push([a, b]);
    }
  return out;
}
