/**
 * ------------------------------------------------------------------
 *  Title    |  /compute: remote compute through the Controller
 *  Ref      |  DESIGN.md §4.1 (Compute), §4.3, §7.3, §13.3
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  What Admin → Compute needs: nodes and their recent
 *           |  operations, actions with a live confirmation chain,
 *           |  costs, rules, adding and forgetting a node; and "Use a
 *           |  cloud model instead" for a turn waiting on a node.
 *  How      |  A thin, validated proxy over the Controller's control
 *           |  plane. Actions get an idempotency key here when the
 *           |  Cockpit did not send one; the operation stream is
 *           |  relayed byte for byte.
 * ------------------------------------------------------------------
 */

import { AncileError } from '@nvx/contracts';
import { NodeAction, type ProviderStatus } from '@nvx/contracts/controller';
import { WakeNowRequest, WakeSettingsBody } from '@nvx/contracts/wake';
import { Hono } from 'hono';
import { ulid } from 'ulid';
import { z } from 'zod';
import type { AppEnv } from '../app';
import { useCloud } from '../gateway/compute';
import { body } from '../http/body';
import { type OwnerAction, ownerOf } from '../http/owner';
import { logFor } from '../obs/logger';
import { proRefusal } from '../pro/routes';
import type { ComputeEffectSink } from '../runs/ledger';
import type { SecretStore } from '../secrets';
import type { ControllerClient } from './controller';
import { saveWakeSettings, wakeLines, wakeNow, wakeSettings } from './wake';

/** The RunPod key, encrypted in Core's secret store; the Controller holds it only in memory. */
export const RUNPOD_KEY_SECRET = 'compute.runpod_api_key';

/**
 * Give the Controller the saved RunPod key whenever it has none: it holds
 * the key only in memory, so after every restart of the Controller (every
 * launch of the desktop app) it starts with none, as "none" or with sample
 * nodes ("fake"). Called at start, once a minute, when the Controller's
 * event stream reconnects, and before Compute reads the provider. Safe to
 * call often: one at a time, only a GET when nothing is needed, and a key
 * RunPod refused is not sent again until the key changes.
 */
export function providerSync(client: ControllerClient, secrets: SecretStore) {
  let running: Promise<void> | null = null;
  let refused: string | null = null;
  // Why the saved key is not in use yet, for Compute to say (null once it is).
  let problem: KeyProblem | null = null;
  const once = async () => {
    if (!client.configured) return;
    const key = await secrets.get(RUNPOD_KEY_SECRET);
    if (!key) {
      problem = null;
      return;
    }
    if (key === refused) return;
    const now = await client.get<ProviderStatus>('/provider');
    if (now.connected) {
      problem = null;
      return;
    }
    try {
      await client.send('PUT', '/provider', { kind: 'runpod', api_key: key });
      refused = null;
      problem = null;
      log.info('the saved RunPod key was given to the Controller');
    } catch (err) {
      // Only RunPod turning the key down is a refusal (a revoked key): asking
      // again every minute would change nothing. RunPod or the Controller not
      // answering (the network still coming up at launch) is tried again.
      const auth = err instanceof AncileError && err.code === 'provider.auth';
      if (auth) refused = key;
      problem = {
        refused: auth,
        title: err instanceof AncileError ? err.title : 'RunPod could not be reached',
        hint:
          err instanceof AncileError && err.hint
            ? err.hint
            : 'NVX Ancile tries the saved key again every minute.',
      };
      throw err;
    }
  };
  const sync = (): Promise<void> => {
    running ??= once()
      .catch((err: unknown) => log.debug({ err }, 'the RunPod key was not given to the Controller'))
      .finally(() => {
        running = null;
      });
    return running;
  };
  return Object.assign(sync, { problem: () => problem });
}

/** Why a saved RunPod key is not connected: refused by RunPod, or not tried yet (no answer). */
export interface KeyProblem {
  refused: boolean;
  title: string;
  hint: string;
}

/** Connect RunPod: the Controller checks the key with RunPod first; only then is it saved here. */
export async function connectRunPod(
  client: ControllerClient,
  secrets: SecretStore | undefined,
  apiKey: string,
  owner: OwnerAction,
): Promise<ProviderStatus> {
  const status = await client.send<ProviderStatus>('PUT', '/provider', { kind: 'runpod', api_key: apiKey });
  await secrets?.set(RUNPOD_KEY_SECRET, apiKey, owner);
  return status;
}

/** The Controller back to no provider (sample nodes in a test profile), and the saved key removed. */
export async function disconnectRunPod(
  client: ControllerClient,
  secrets: SecretStore | undefined,
  owner: OwnerAction,
): Promise<ProviderStatus> {
  const status = await client.send<ProviderStatus>('DELETE', '/provider');
  await secrets?.delete(RUNPOD_KEY_SECRET, owner);
  return status;
}

const log = logFor('compute');
const enc = encodeURIComponent;

const ActionBody = z
  .object({
    action: NodeAction,
    idempotency_key: z.string().min(8).max(200).optional(),
    reason: z.string().max(500).optional(),
  })
  .strict();

const AddNodeBody = z
  .object({
    provider_ref: z.string().min(1).max(500),
    name: z.string().min(1).max(120).optional(),
    served_models: z.array(z.string().min(1).max(200)).max(50).optional(),
    storage_rate_month: z.number().nonnegative().max(100_000).optional(),
  })
  .strict();

const RuleBody = z.object({
  id: z.string().max(64).optional(),
  kind: z.enum(['idle_timeout', 'schedule', 'cost_cap']),
  enabled: z.boolean(),
  config: z.record(z.string(), z.unknown()),
});

/**
 * The free edition runs one GPU node; GPU fleet (Pro) runs many. Sample
 * nodes never count, and nodes added before are never switched off.
 */
async function assertRoomForNode(client: ControllerClient, refusal: Error | null) {
  if (!refusal) return;
  const { items } = await client.get<{ items: { provider: string }[] }>('/nodes');
  if (items.filter((n) => n.provider !== 'fake').length >= 1) throw refusal;
}

export function computeRoutes(deps: {
  client: ControllerClient;
  /** Where the RunPod key is kept; absent (tests) means it cannot be connected from the app. */
  secrets?: SecretStore;
  /** Pro's licence check; absent (tests, older wiring) means no limit. */
  hasFeature?: (f: 'fleet') => boolean;
  /** The one key sync Core runs (start, each minute, reconnects), so Compute says what it last saw. */
  sync?: ReturnType<typeof providerSync>;
  /** CM3: whether a thread is in a private notebook (it then sees and wakes only machines on your network). */
  privateThread?: (threadId: string) => Promise<boolean>;
  /** RL1c: a person's action from Compute gets a small row in the run ledger (kind `compute`). */
  effects?: Pick<ComputeEffectSink, 'recordCompute'>;
  now?: () => Date;
}) {
  const r = new Hono<AppEnv>();
  const { client } = deps;

  r.get('/compute/status', async (c) => {
    if (!client.configured)
      return c.json({ configured: false, reachable: false, sample: false, provider: null });
    try {
      const { items } = await client.get<{ items: { provider: string }[] }>('/nodes');
      const providers = [...new Set(items.map((n) => n.provider))];
      return c.json({
        configured: true,
        reachable: true,
        sample: providers.length > 0 && providers.every((p) => p === 'fake'),
        provider: providers[0] ?? null,
      });
    } catch {
      return c.json({ configured: true, reachable: false, sample: false, provider: null });
    }
  });

  const sync = deps.sync ?? (deps.secrets ? providerSync(client, deps.secrets) : null);

  // Which provider manages nodes, and connecting RunPod from the app (the key
  // is checked by the Controller against RunPod before it is saved here).
  r.get('/compute/provider', async (c) => {
    await sync?.();
    const status = await client.get<ProviderStatus>('/provider');
    const key_saved = !!(await deps.secrets?.get(RUNPOD_KEY_SECRET));
    return c.json({
      ...status,
      key_saved,
      key_problem: key_saved && !status.connected ? (sync?.problem() ?? null) : null,
    });
  });
  r.put('/compute/provider', async (c) => {
    const { api_key } = await body(c, z.object({ api_key: z.string().trim().min(8).max(400) }));
    const status = await connectRunPod(
      client,
      deps.secrets,
      api_key,
      ownerOf(c, 'A provider key can only be saved by you.'),
    );
    return c.json({ ...status, key_saved: !!deps.secrets, key_problem: null });
  });
  r.delete('/compute/provider', async (c) => {
    const status = await disconnectRunPod(
      client,
      deps.secrets,
      ownerOf(c, 'A provider key can only be removed by you.'),
    );
    return c.json({ ...status, key_saved: false, key_problem: null });
  });

  r.get('/compute/nodes', async (c) => c.json(await client.get('/nodes')));
  // The settings for a pod set up by hand, its key included (shown to you, never logged).
  r.get('/compute/node-setup', async (c) => c.json(await client.get('/node-setup')));
  r.post('/compute/nodes', async (c) => {
    const req = await body(c, AddNodeBody);
    // GPU fleet is the licence's and, in a team, the caller's Pro seat's.
    if (deps.hasFeature)
      await assertRoomForNode(client, proRefusal(deps.hasFeature('fleet'), 'fleet', c.get('principal')));
    return c.json(await client.send('POST', '/nodes', req), 201);
  });
  r.delete('/compute/nodes/:id', async (c) => {
    await client.send('DELETE', `/nodes/${enc(c.req.param('id'))}`);
    return c.body(null, 204);
  });
  r.get('/compute/nodes/:id/operations', async (c) =>
    c.json(await client.get(`/nodes/${enc(c.req.param('id'))}/operations?limit=10`)),
  );
  r.post('/compute/nodes/:id/actions', async (c) => {
    const req = await body(c, ActionBody);
    const nodeId = c.req.param('id');
    const reason = req.reason ?? 'Asked in Settings → Models';
    const out = await client.send('POST', `/nodes/${enc(nodeId)}/actions`, {
      action: req.action,
      idempotency_key: req.idempotency_key ?? `ui-${ulid()}`,
      reason,
    });
    if (deps.effects) {
      // The node's name and listed rate, if the Controller answers; the record is made either way.
      const node = await client
        .get<{ items: { id: string; name: string; hourly_rate: number }[] }>('/nodes')
        .then((l) => l.items.find((n) => n.id === nodeId))
        .catch(() => undefined);
      await deps.effects
        .recordCompute({
          runId: null,
          threadId: null,
          effect: {
            at: (deps.now?.() ?? new Date()).toISOString(),
            action: req.action,
            by: 'person',
            node_id: nodeId,
            node_name: node?.name ?? null,
            rate_usd_hour: req.action === 'start' && node ? node.hourly_rate : null,
            expected_hours: null,
            estimated_usd: null,
            settled_usd: null,
            reason: reason.slice(0, 500),
            note: '',
          },
        })
        .catch(() => undefined);
    }
    return c.json(out, 202);
  });

  r.get('/compute/operations/:id', async (c) =>
    c.json(await client.get(`/operations/${enc(c.req.param('id'))}`)),
  );
  r.get('/compute/operations/:id/stream', async (c) => {
    const res = await client.raw(`/operations/${enc(c.req.param('id'))}/stream`, c.req.raw.signal);
    return new Response(res.body, {
      status: res.status,
      headers: { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' },
    });
  });

  r.get('/compute/costs', async (c) => {
    const month = c.req.query('month');
    return c.json(await client.get(`/costs${month ? `?month=${enc(month)}` : ''}`));
  });

  r.get('/compute/rules', async (c) => c.json(await client.get('/rules')));
  r.post('/compute/rules', async (c) =>
    c.json(await client.send('POST', '/rules', await body(c, RuleBody)), 201),
  );
  r.delete('/compute/rules/:id', async (c) => {
    await client.send('DELETE', `/rules/${enc(c.req.param('id'))}`);
    return c.body(null, 204);
  });

  // CM3: "Wake now" for the sleeping nodes a thread's models run on; never a wake by itself.
  const isPrivate = async (threadId: string | undefined) =>
    threadId && deps.privateThread ? await deps.privateThread(threadId).catch(() => true) : false;
  r.get('/compute/wake', async (c) => {
    const models = c.req.queries('model') ?? [];
    const thread = c.req.query('thread');
    if (!client.configured) return c.json({ items: [] });
    const items = await wakeLines(client, models.slice(0, 20), { privateThread: await isPrivate(thread) });
    return c.json({ items });
  });
  r.post('/compute/nodes/:id/wake', async (c) => {
    const req = await body(c, WakeNowRequest);
    const out = await wakeNow(client, c.req.param('id'), {
      nearCapOk: req.near_cap_ok === true,
      privateThread: await isPrivate(req.thread_id),
    });
    return c.json(out, 202);
  });

  // CM2: a machine on your network: its MAC address and stop command (the key is write-only).
  r.get('/compute/nodes/:id/wake-settings', async (c) =>
    c.json(await wakeSettings(client, deps.secrets, c.req.param('id'))),
  );
  r.put('/compute/nodes/:id/wake-settings', async (c) => {
    const req = await body(c, WakeSettingsBody);
    return c.json(
      await saveWakeSettings(
        client,
        deps.secrets,
        c.req.param('id'),
        req,
        ownerOf(c, 'A stop command and its SSH key can only be saved by you.'),
      ),
    );
  });

  // A turn waiting for a GPU node: stop waiting and let the next model answer.
  r.post('/runs/:id/use-cloud', (c) => {
    useCloud(c.req.param('id'));
    return c.json({ ok: true });
  });

  return r;
}
