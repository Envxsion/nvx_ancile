/**
 * ------------------------------------------------------------------
 *  Title    |  Health: what the supervisor does when a service changes
 *  Ref      |  DESIGN.md health supervisor
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Log every health transition, publish it on the bus,
 *           |  record it, and tell the person when a service restarts,
 *           |  comes back or needs attention.
 *  How      |  `supervisorHooks` returns the hooks startSupervisor
 *           |  calls after each probe and each change.
 *  Note     |  Moved out of main.ts unchanged, so main.ts stays under
 *           |  its line limit. The names in notices match the Health
 *           |  screen's.
 * ------------------------------------------------------------------
 */

import type { Sql } from 'postgres';
import type { EventBus } from '../events/bus';
import { logFor } from '../obs/logger';
import { recordHealth } from './routes';
import type { SupervisorHooks } from './supervisor';

const supervisorLog = logFor('supervisor');

/** The names people see for services in notices (the Health screen uses the same). */
const SERVICE_NAMES: Record<string, string> = {
  postgres: 'The database',
  knowledge: 'Knowledge',
  notebook: 'Notebooks',
  agent: 'The lab',
  controller: 'The Controller',
  disk: 'Disk space',
  bus: 'The message bus',
};
const serviceName = (id: string) => SERVICE_NAMES[id] ?? id.charAt(0).toUpperCase() + id.slice(1);

/** The hooks the supervisor calls: the bus, the log, the health table and the person's notices. */
export function supervisorHooks(events: EventBus, sql: Sql): SupervisorHooks {
  return {
    // Only a window showing the Health page asks for these; at rest they go nowhere.
    onProbed: (state) =>
      void events
        .publish({
          type: 'health.probed',
          service: state.service,
          status: state.status,
          latency_ms: state.latencyMs,
        })
        .catch(() => undefined),
    onChange: async (state, action, remediation) => {
      // Every transition is in the log too, not only on the event bus, so
      // "what happened at 3am" is answerable from Admin → Logs.
      const line = {
        target: state.service,
        status: state.status,
        action,
        failures: state.consecutiveFailures,
        error: state.lastError,
      };
      if (state.status === 'ok') {
        // The last error describes the outage that just ended, not a current fault.
        const { error: lastError, ...rest } = line;
        supervisorLog.info(
          { ...rest, ...(action === 'recovered' && { recovered_from: lastError }) },
          `${state.service} is healthy`,
        );
      } else if (action === 'needs_attention' || state.status === 'down')
        supervisorLog.error({ ...line, remediation }, `${state.service} is down`);
      else supervisorLog.warn(line, `${state.service} is ${state.status}`);
      await events.publish({
        type: 'health.changed',
        service: state.service,
        status: state.status,
        ...(!!state.lastError && { detail: state.lastError }),
      });
      await recordHealth(sql, state, state.status === 'ok' ? null : remediation).catch((err: unknown) =>
        supervisorLog.warn({ err }, 'could not record the health change'),
      );
      if (action === 'restart')
        await events.publish({
          type: 'notification',
          id: `ntf_restart_${state.service}_${Date.now()}`,
          level: 'warn',
          title: `Restarting ${serviceName(state.service).replace(/^The /, 'the ')}`,
          body: state.lastError ? `It stopped answering: ${state.lastError}` : 'Restart requested.',
          action: { label: 'Open health', href: '/settings/health' },
          category: 'health',
        });
      if (action === 'recovered' && state.restarts.length)
        await events.publish({
          type: 'notification',
          id: `ntf_recovered_${state.service}_${Date.now()}`,
          level: 'success',
          title: `${serviceName(state.service)} is back`,
          action: { label: 'Open health', href: '/settings/health' },
          category: 'health',
        });
      if (action === 'needs_attention') {
        await events.publish({
          type: 'notification',
          id: `ntf_health_${state.service}`,
          level: 'error',
          title: `${serviceName(state.service)} needs attention`,
          body: `${state.lastError ?? 'It stopped answering.'} ${remediation}`,
          action: { label: 'Open health', href: '/settings/health' },
          category: 'health',
        });
      }
    },
  };
}
