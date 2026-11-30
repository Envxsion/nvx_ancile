/**
 * ------------------------------------------------------------------
 *  Title    |  Coming up
 *  Ref      |  ROADMAP SD1 · packages/contracts/src/schedule.ts
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  One list of what will run in the next 24 hours:
 *           |  automations, stale checks, backups and node schedules.
 *  How      |  The runner lists its own jobs (they share one clock);
 *           |  node schedules are read from the Controller's rules and
 *           |  worked out with the same time rule, in each rule's zone.
 *           |  If the Controller cannot be reached the node schedules
 *           |  are named as unknown and everything else is still listed.
 *  Note     |  TODO(phase-6): Pro seam.
 * ------------------------------------------------------------------
 */

import {
  type ComingUp,
  type ComingUpItem,
  type controller,
  describeCron,
  runsBetween,
  validZone,
} from '@nvx/contracts';
import { Hono } from 'hono';
import type { AppEnv } from '../app';
import type { ControllerClient } from '../compute/controller';
import { logFor } from '../obs/logger';
import type { AutomationRunner } from './runner';

const log = logFor('schedule');

const DAY: Record<string, number> = { sun: 0, mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6 };

export interface ComingUpDeps {
  runner: Pick<AutomationRunner, 'upcoming' | 'zone'>;
  /** Absent, or not set up: there are no node schedules, which is not a problem. */
  controller?: Pick<ControllerClient, 'configured' | 'get'>;
  now?: () => Date;
}

const ACTION_WORDS: Record<string, string> = {
  stop: 'Stop',
  start: 'Start',
  restart: 'Restart',
  terminate: 'Remove',
};

export async function comingUp(deps: ComingUpDeps, hours = 24): Promise<ComingUp> {
  const from = (deps.now ?? (() => new Date()))();
  const until = new Date(from.getTime() + hours * 3_600_000);
  const items: ComingUpItem[] = await deps.runner.upcoming(from, until);
  const unknown: ComingUp['unknown'] = [];

  if (deps.controller?.configured) {
    try {
      const { items: rules } = await deps.controller.get<{ items: controller.Rule[] }>('/rules');
      for (const rule of rules) {
        if (rule.kind !== 'schedule' || !rule.enabled) continue;
        const c = rule.config;
        // A saved rule with a zone this computer does not know is shown as its own unknown, not dropped.
        if (!validZone(c.tz)) {
          unknown.push({
            source: 'node_schedule',
            reason: `A node schedule uses the time zone "${c.tz}", which is not known here.`,
          });
          continue;
        }
        let runs: Date[];
        try {
          runs = runsBetween(c.cron, c.tz, from, until, {
            weekdays: c.weekdays?.map((d) => DAY[d] as number),
            limit: 500,
          });
        } catch {
          unknown.push({
            source: 'node_schedule',
            reason: `A node schedule has a schedule that cannot be read ("${c.cron}").`,
          });
          continue;
        }
        if (!runs.length) continue;
        const scope =
          c.node_ids === '*'
            ? 'all nodes'
            : c.node_ids.length === 1
              ? '1 node'
              : `${c.node_ids.length} nodes`;
        items.push({
          id: rule.id,
          source: 'node_schedule',
          title: `${ACTION_WORDS[c.action] ?? c.action} ${scope}`,
          words:
            describeCron(c.cron) + (c.weekdays && c.weekdays.length < 7 ? ` (${c.weekdays.join(', ')})` : ''),
          at: (runs[0] as Date).toISOString(),
          later: runs.slice(1, 4).map((d) => d.toISOString()),
          count: runs.length,
          zone: c.tz,
          href: '/compute',
          note: null,
        });
      }
    } catch (err) {
      log.warn({ err: err instanceof Error ? err.message : String(err) }, 'node schedules could not be read');
      unknown.push({
        source: 'node_schedule',
        reason: 'The Controller is not answering, so node schedules are not shown. Everything else is.',
      });
    }
  }
  items.sort((a, b) => Date.parse(a.at) - Date.parse(b.at) || a.title.localeCompare(b.title));
  return { zone: deps.runner.zone, from: from.toISOString(), until: until.toISOString(), items, unknown };
}

/** GET /schedule/coming-up: read-only. */
export function scheduleRoutes(deps: ComingUpDeps) {
  const r = new Hono<AppEnv>();
  r.get('/schedule/coming-up', async (c) => {
    const h = Number(c.req.query('hours') ?? 24);
    return c.json(await comingUp(deps, Number.isFinite(h) ? Math.min(Math.max(h, 1), 24) : 24));
  });
  return r;
}
