/**
 * ------------------------------------------------------------------
 *  Title    |  Wake now, and your own machines' wake settings
 *  Ref      |  roadmap CM3, CM2 · DESIGN.md §7.3 · contracts/wake.ts
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Opening a thread whose model runs on a sleeping node
 *           |  offers "Wake now (about 2 min, about $0.02 until idle)",
 *           |  so it starts while you type. The click is yours: nothing
 *           |  here wakes a node by itself. And a machine on your
 *           |  network gets a MAC address and a stop command, with the
 *           |  SSH key kept in the secret store.
 *  How      |  wakeLines reads the node list, each node's own recent
 *           |  operations (its start time), the rules (its idle stop)
 *           |  and the month's costs (the cap). Unknown is null, never
 *           |  a guess. wakeNow asks the Controller for one start with
 *           |  the wake grace, and refuses near the cap unless you
 *           |  said wake anyway. A private notebook sees and wakes only
 *           |  machines on your network.
 *           |  wakeKeySync gives each saved SSH key back to the
 *           |  Controller, which holds keys only in memory.
 *  Note     |  These are the person's own wakes: an agent's go through
 *           |  compute_node_action and its caps (agent.ts).
 *           |  TODO(phase-6): Pro seam.
 * ------------------------------------------------------------------
 */

import { AncileError } from '@nvx/contracts';
import {
  type ComputeNode,
  type CostSummary,
  type Operation,
  type Rule,
  WAKE_GRACE_MINUTES,
  type WakeSettings,
  WakeSettingsInput,
} from '@nvx/contracts/controller';
import {
  medianStartSeconds,
  NEAR_CAP_SHARE,
  type WakeLine,
  type WakeSettingsBody,
  type WakeSettingsView,
  wakeEstimateUsd,
} from '@nvx/contracts/wake';
import { ulid } from 'ulid';
import type { OwnerAction } from '../http/owner';
import { logFor } from '../obs/logger';
import type { SecretStore } from '../secrets';
import { nodeModelId } from './bridge';
import type { ControllerClient } from './controller';

const log = logFor('compute');
const enc = encodeURIComponent;

/** The SSH key for a machine's stop command, by node id, in the secret store. */
export const sshKeySecret = (nodeId: string) => `compute.ssh_key.${nodeId}`;

const LIVE = new Set(['requested', 'acknowledged', 'in_progress']);
/** A failed wake older than this is history, not news. */
const FAILURE_FRESH_MS = 60 * 60_000;

/** The idle rule that will stop this node: the shortest enabled one that covers it. */
export function idleMinutesFor(rules: readonly Rule[], nodeId: string): number | null {
  const mins = rules
    .filter((r): r is Extract<Rule, { kind: 'idle_timeout' }> => r.kind === 'idle_timeout' && r.enabled)
    .filter((r) => r.config.node_ids === '*' || r.config.node_ids.includes(nodeId))
    .map((r) => r.config.idle_minutes);
  return mins.length ? Math.min(...mins) : null;
}

/** One line for a sleeping node, from its own numbers. Pure, for tests and the gallery. */
export function lineFor(
  node: ComputeNode,
  ops: readonly Operation[],
  rules: readonly Rule[],
  costs: Pick<CostSummary, 'total_to_date' | 'cap'> | null,
  now = Date.now(),
): WakeLine {
  const local = node.provider === 'local';
  const rate = local ? 0 : node.hourly_rate;
  const startS = medianStartSeconds(ops);
  const idle = idleMinutesFor(rules, node.id);
  const estimate = wakeEstimateUsd(rate, startS, idle, WAKE_GRACE_MINUTES);
  const lastStart = ops.find((o) => o.action === 'start');
  const live = lastStart && LIVE.has(lastStart.status) ? lastStart : null;
  const failed =
    !live &&
    lastStart &&
    (lastStart.status === 'failed' || lastStart.status === 'timed_out') &&
    now - Date.parse(lastStart.updated_at) < FAILURE_FRESH_MS
      ? lastStart
      : null;
  let cap: WakeLine['cap'] = null;
  if (costs?.cap && costs.cap > 0) {
    const spent = costs.total_to_date;
    // Without a known estimate, an hour at its rate stands in for "this wake".
    const adds = estimate ?? rate;
    cap = {
      spent_usd: Math.round(spent * 100) / 100,
      cap_usd: costs.cap,
      near: rate > 0 && spent + adds >= costs.cap * NEAR_CAP_SHARE,
      over: spent >= costs.cap,
    };
  }
  return {
    node_id: node.id,
    name: node.name,
    local,
    state: live || node.observed_state === 'starting' ? 'waking' : failed ? 'failed' : 'asleep',
    can_wake: !local || node.wake?.can_wake === true,
    start_s: startS,
    hourly_rate: rate,
    idle_minutes: idle,
    estimate_usd: estimate,
    grace_minutes: WAKE_GRACE_MINUTES,
    cap,
    failure: failed
      ? {
          title: failed.error?.provider_message ?? `${node.name} did not start.`,
          hint: failed.error?.suggestion ?? 'Try again, or open Settings → Models to see what happened.',
        }
      : null,
    operation_id: live?.id ?? null,
  };
}

const ASLEEP = new Set<ComputeNode['observed_state']>(['stopped', 'stopping', 'starting', 'unknown']);

/** The sleeping nodes these models run on, as lines. */
export async function wakeLines(
  client: ControllerClient,
  models: readonly string[],
  opts: { privateThread: boolean },
): Promise<WakeLine[]> {
  if (!client.configured || models.length === 0) return [];
  const { items } = await client.get<{ items: ComputeNode[] }>('/nodes');
  const want = new Set(models);
  const nodes = items.filter(
    (n) =>
      ASLEEP.has(n.observed_state) &&
      n.served_models.some((m) => want.has(nodeModelId(m))) &&
      // A private notebook keeps its work on your machines: no pods.
      (!opts.privateThread || n.provider === 'local'),
  );
  if (nodes.length === 0) return [];
  const [rules, costs] = await Promise.all([
    client.get<{ items: Rule[] }>('/rules').then((r) => r.items),
    client.get<CostSummary>('/costs').catch(() => null),
  ]);
  return Promise.all(
    nodes.map(async (n) => {
      const ops = await client
        .get<{ items: Operation[] }>(`/nodes/${enc(n.id)}/operations?limit=10`)
        .then((r) => r.items)
        .catch(() => []);
      return lineFor(n, ops, rules, costs);
    }),
  );
}

function nearCap(line: WakeLine): AncileError {
  const c = line.cap as NonNullable<WakeLine['cap']>;
  return new AncileError({
    code: 'compute.wake_near_cap',
    title: c.over ? 'The monthly GPU cap is reached' : 'Near the monthly GPU cap',
    hint: `$${c.spent_usd.toFixed(2)} of $${c.cap_usd.toFixed(2)} is spent this month. Choose Wake anyway to start ${line.name}, or raise the cap in Settings → Models → Rules.`,
    status: 409,
    errorClass: 'permanent',
  });
}

/** Start one node, on your click, with the wake grace. Near the cap only when you said so. */
export async function wakeNow(
  client: ControllerClient,
  nodeId: string,
  opts: { nearCapOk: boolean; privateThread: boolean },
): Promise<{ operation_id: string }> {
  const { items } = await client.get<{ items: ComputeNode[] }>('/nodes');
  const node = items.find((n) => n.id === nodeId);
  if (!node)
    throw new AncileError({
      code: 'node.not_found',
      title: 'No such node',
      hint: 'Refresh the node list; it may have been removed.',
      status: 404,
      errorClass: 'permanent',
    });
  if (opts.privateThread && node.provider !== 'local')
    throw new AncileError({
      code: 'compute.private',
      title: 'A private notebook does not use GPU nodes',
      hint: 'A private notebook keeps its work on your own machines. Use a machine on your network or a local model, or ask from a notebook that is not private.',
      status: 403,
      errorClass: 'permanent',
    });
  const [rules, costs, ops] = await Promise.all([
    client.get<{ items: Rule[] }>('/rules').then((r) => r.items),
    client.get<CostSummary>('/costs').catch(() => null),
    client
      .get<{ items: Operation[] }>(`/nodes/${enc(nodeId)}/operations?limit=10`)
      .then((r) => r.items)
      .catch(() => []),
  ]);
  const line = lineFor(node, ops, rules, costs);
  if (!line.can_wake)
    throw new AncileError({
      code: 'compute.wake_manual',
      title: `${node.name} can't be woken from here yet`,
      hint: `Add its MAC address in Settings → Models → ${node.name} → Wake and stop, or turn it on by hand.`,
      status: 409,
      errorClass: 'permanent',
    });
  if (line.cap?.near && !opts.nearCapOk) throw nearCap(line);
  if (line.operation_id) return { operation_id: line.operation_id };
  return client.send<{ operation_id: string }>('POST', `/nodes/${enc(nodeId)}/actions`, {
    action: 'start',
    idempotency_key: `wake-now-${nodeId}-${ulid()}`,
    reason: 'Wake now, asked in a thread',
    idle_grace_minutes: WAKE_GRACE_MINUTES,
  });
}

/* ---- CM2: wake settings --------------------------------------------------- */

const PRIVATE_KEY = /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]+-----END [A-Z0-9 ]*PRIVATE KEY-----/;

export async function wakeSettings(
  client: ControllerClient,
  secrets: SecretStore | undefined,
  nodeId: string,
): Promise<WakeSettingsView> {
  const view = await client.get<WakeSettings>(`/nodes/${enc(nodeId)}/wake`);
  return { ...view, key_saved: !!(await secrets?.get(sshKeySecret(nodeId))) };
}

/** Save a machine's MAC address and stop command; its key to the secret store, then to the Controller. */
export async function saveWakeSettings(
  client: ControllerClient,
  secrets: SecretStore | undefined,
  nodeId: string,
  body: WakeSettingsBody,
  owner: OwnerAction,
): Promise<WakeSettingsView> {
  const input = WakeSettingsInput.safeParse({
    mac: body.mac || null,
    broadcast: body.broadcast || null,
    ssh: body.ssh ?? null,
  });
  if (!input.success) {
    const mac = input.error.issues.some((i) => i.path[0] === 'mac');
    throw new AncileError({
      code: mac ? 'wake.mac_invalid' : 'compute.wake_settings_invalid',
      title: mac ? 'That is not a MAC address' : 'Those wake settings are not complete',
      hint: mac
        ? 'Use six pairs of hex digits, like 3c:7c:3f:1a:2b:4d. It is on the machine, in its network settings.'
        : input.error.issues
            .map((i) => `${i.path.join('.')}: ${i.message}`)
            .join(' ')
            .slice(0, 300),
      status: 422,
      errorClass: 'permanent',
    });
  }
  const key = body.private_key?.trim();
  if (key && !PRIVATE_KEY.test(key))
    throw new AncileError({
      code: 'compute.ssh_key_invalid',
      title: 'That does not look like an SSH private key',
      hint: 'Paste the whole private key file, from its BEGIN line to its END line. A key with a passphrase cannot be used here.',
      status: 422,
      errorClass: 'permanent',
    });
  await client.send('PUT', `/nodes/${enc(nodeId)}/wake`, input.data);
  if (!input.data.ssh || body.private_key === null) {
    await secrets?.delete(sshKeySecret(nodeId), owner);
    await client.send('DELETE', `/nodes/${enc(nodeId)}/ssh-key`).catch(() => undefined);
  } else if (key) {
    await secrets?.set(sshKeySecret(nodeId), key, owner);
    await client.send('PUT', `/nodes/${enc(nodeId)}/ssh-key`, { private_key: key });
  }
  return wakeSettings(client, secrets, nodeId);
}

/**
 * Give each saved SSH key back to a Controller that has none (it holds keys
 * only in memory, so every restart of it starts without them). Safe to call
 * often: one at a time, and only reads when nothing is missing.
 */
export function wakeKeySync(client: ControllerClient, secrets: SecretStore) {
  let running: Promise<void> | null = null;
  const once = async () => {
    if (!client.configured) return;
    const { items } = await client.get<{ items: ComputeNode[] }>('/nodes');
    for (const n of items) {
      if (n.provider !== 'local' || n.wake?.can_stop) continue;
      const key = await secrets.get(sshKeySecret(n.id));
      if (!key) continue;
      const view = await client.get<WakeSettings>(`/nodes/${enc(n.id)}/wake`);
      if (!view.ssh || view.ssh_key_loaded) continue;
      await client.send('PUT', `/nodes/${enc(n.id)}/ssh-key`, { private_key: key });
      log.info({ node_id: n.id }, 'a saved SSH key was given to the Controller');
    }
  };
  return (): Promise<void> => {
    running ??= once()
      .catch((err: unknown) => log.debug({ err }, 'SSH keys were not given to the Controller'))
      .finally(() => {
        running = null;
      });
    return running;
  };
}
