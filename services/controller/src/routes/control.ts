/**
 * ------------------------------------------------------------------
 *  Title    |  /control/v1: the control plane
 *  Ref      |  DESIGN.md §4.3, contracts/controller.ts
 *  ID       |  controller
 * ------------------------------------------------------------------
 *  Purpose  |  Nodes, actions with confirmation chains, costs, rules,
 *           |  routes, and the event streams the Cockpit renders.
 *  How      |  POST actions answers 202 with an operation id at once;
 *           |  the executor runs in the background and every step is
 *           |  pushed on /operations/:id/stream and /events.
 * ------------------------------------------------------------------
 */

import { randomUUID } from 'node:crypto';
import {
  ActionRequest,
  ConnectProviderRequest,
  CreateNodeRequest,
  NODE_START_SCRIPT,
  type NodeSetup,
  type ProviderStatus,
  Rule,
  SshKeyRequest,
  vllmEnv,
  type WakeSettings,
  WakeSettingsInput,
} from '@nvx/contracts/controller';
import { Hono } from 'hono';
import { streamSSE } from 'hono/streaming';
import { z } from 'zod';
import { computeCosts, monthOf } from '../costs/compute';
import { type AppEnv, apiError, trace } from '../http';
import { componentLogger } from '../logger';
import { reconcile, register } from '../nodes';
import { type ExecutorDeps, runOperation } from '../operations/executor';
import { advance, createOperation, isTerminal, precheck, resolveIdempotency } from '../operations/machine';
import { ProviderError } from '../providers/types';
import {
  hostOf,
  type Iface,
  type LocalWake,
  realInterfaces,
  type SshKeys,
  subnetOf,
} from '../providers/wake';
import type { WakeGrace } from '../rules/grace';
import type { NodeRecord, Store, StoreEvent } from '../store';

export interface ControlDeps extends ExecutorDeps {
  store: Store;
  costCapUsd: number;
  newId?: (prefix: 'opn' | 'rul') => string;
  connectProvider?: (apiKey: string | null) => Promise<ProviderStatus & { ok: boolean; refused?: boolean }>;
  /** CONTROLLER_NODE_TOKEN: the key every node's vLLM requires, and the Controller sends. */
  nodeToken?: string;
  /** CM3: wakes you asked for, left alone by the idle rule until the first request. */
  grace?: WakeGrace;
  /** CM2: SSH keys for stop commands, held in memory only. Absent: machines on your network can't be set up. */
  sshKeys?: SshKeys;
  interfaces?: () => Iface[];
}

const ulidish = (prefix: string) =>
  `${prefix}_${randomUUID().replaceAll('-', '').slice(0, 26).toUpperCase()}`;

export function publicNode(n: NodeRecord) {
  const { createdAt: _c, terminatedAt: _t, runningSince: _r, ...rest } = n;
  return rest;
}

/** CM2: whether a machine on your network can be woken and put to sleep from here. */
export function wakeSummary(n: NodeRecord, wake: LocalWake | null, keys: SshKeys | undefined) {
  return { can_wake: !!wake?.mac, can_stop: !!wake?.ssh && !!keys?.has(n.id) };
}

export function controlRoutes(deps: ControlDeps) {
  const { store } = deps;
  const newId = deps.newId ?? ulidish;
  const now = deps.now ?? (() => new Date());
  const app = new Hono<AppEnv>();
  // Also mounted standalone (wake path, rule runner), so it sets its own trace id.
  app.use('*', trace);

  // Listing also reconciles with the provider (at most every 15 s, a few seconds at most),
  // so a pod deleted in the provider's console does not stay "running" here.
  let lastSync = 0;
  app.get('/nodes', async (c) => {
    const t = now().getTime();
    if (t - lastSync > 15_000 && deps.provider.id !== 'fake' && deps.provider.id !== 'none') {
      lastSync = t;
      await Promise.race([
        reconcile(store, deps.provider, now()).catch(() => 0),
        new Promise((r) => setTimeout(r, 5_000).unref?.()),
      ]);
    }
    const nodes = await store.listNodes();
    return c.json({
      items: await Promise.all(
        nodes.map(async (n) =>
          n.provider === 'local'
            ? { ...publicNode(n), wake: wakeSummary(n, await store.getWake(n.id), deps.sshKeys) }
            : publicNode(n),
        ),
      ),
    });
  });

  // Which provider manages nodes; connecting RunPod from the app (docs/compute.md).
  app.get('/provider', async (c) => {
    const kind = deps.provider.id;
    const idle = kind === 'fake' || kind === 'none';
    const ping = idle
      ? null
      : await deps.provider.ping().catch((e: unknown) => ({ ok: false, detail: String(e) }));
    const out: ProviderStatus = {
      kind,
      connected: !idle,
      detail: ping
        ? ping.detail
        : kind === 'fake'
          ? 'Sample nodes: no provider is connected.'
          : 'No GPU provider is connected.',
    };
    return c.json(out);
  });

  app.put('/provider', async (c) => {
    const parsed = ConnectProviderRequest.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success)
      return apiError(
        c,
        422,
        'request.invalid',
        'That is not a RunPod API key',
        'Paste the key from RunPod → Settings → API Keys.',
      );
    if (!deps.connectProvider)
      return apiError(
        c,
        501,
        'provider.fixed',
        'This Controller cannot change provider',
        'Its provider is set where it is deployed.',
      );
    const r = await deps.connectProvider(parsed.data.api_key);
    if (!r.ok && r.refused)
      return apiError(c, 422, 'provider.auth', 'RunPod did not accept that key', r.detail);
    // RunPod not answering says nothing about the key: Core keeps it and tries again.
    if (!r.ok)
      return apiError(c, 503, 'provider.unreachable', 'RunPod could not be reached', r.detail, {
        retryable: true,
      });
    const { ok: _ok, refused: _refused, ...status } = r;
    return c.json(status);
  });

  app.delete('/provider', async (c) => {
    if (!deps.connectProvider)
      return apiError(
        c,
        501,
        'provider.fixed',
        'This Controller cannot change provider',
        'Its provider is set where it is deployed.',
      );
    const real = (await store.listNodes()).filter((n) => n.provider !== 'fake' && n.provider !== 'none');
    if (real.length)
      return apiError(
        c,
        409,
        'provider.nodes_exist',
        `${real.length} node${real.length === 1 ? ' is' : 's are'} still managed through RunPod`,
        'Remove them in Settings → Models → Where models run first; their pods stay in your RunPod account.',
      );
    const { ok: _ok, ...status } = await deps.connectProvider(null);
    return c.json(status);
  });

  // For a pod set up by hand: the bootstrap and the key this Controller sends
  // (docs/compute.md). Behind the Controller token, like every /control route.
  app.get('/node-setup', (c) => {
    const token = deps.nodeToken ?? null;
    const out: NodeSetup = {
      start_command: `bash -c "${NODE_START_SCRIPT}"`,
      env: {
        ANCILE_MODEL: '<Hugging Face model id>',
        ...(token && { ANCILE_NODE_API_KEY: token, CONTROLLER_NODE_TOKEN: token }),
      },
      node_token: token,
    };
    return c.json(out);
  });

  const RegisterBody = z.object({
    provider_ref: z.string().min(1).max(500),
    name: z.string().min(1).max(120).optional(),
    served_models: z.array(z.string().min(1).max(200)).max(50).optional(),
    storage_rate_month: z.number().nonnegative().max(100_000).optional(),
  });

  // Bring an existing pod (or a LAN machine) under management.
  app.post('/nodes', async (c) => {
    const parsed = RegisterBody.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success)
      return apiError(
        c,
        422,
        'request.invalid',
        'The node could not be added',
        'Send {provider_ref} with the pod id (RunPod) or the server URL (local network).',
      );
    try {
      const node = await register(store, deps.provider, parsed.data, now());
      return c.json(publicNode(node), 201);
    } catch (err) {
      if (err instanceof ProviderError)
        return apiError(
          c,
          422,
          `provider.${err.error.code}`,
          err.error.provider_message,
          err.error.suggestion,
        );
      throw err;
    }
  });

  // Create a new node at the provider (a RunPod pod), then watch it come up
  // through the same confirmation chain as a start. Providers that only
  // manage existing machines answer 501.
  app.post('/nodes/create', async (c) => {
    const parsed = CreateNodeRequest.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success)
      return apiError(
        c,
        422,
        'request.invalid',
        'The new node was not described in the expected shape',
        'Send {name, spec {gpu_type_id, image or template_id, …}, idempotency_key}.',
        { context: { issues: parsed.error.issues } },
      );
    const req = parsed.data;
    // A model and precision chosen in the Cockpit become the bootstrap's
    // ANCILE_MODEL and ANCILE_VLLM_ARGS; anything already in env wins.
    if (req.spec.vllm) req.spec.env = { ...vllmEnv(req.spec.vllm), ...req.spec.env };
    if (!req.spec.image && !req.spec.template_id)
      return apiError(
        c,
        422,
        'request.invalid',
        'A new node needs an image or a template',
        'Choose a template, or give the container image to run.',
      );
    const create = deps.provider.create?.bind(deps.provider);
    if (!create)
      return apiError(
        c,
        501,
        'provider.cannot_create',
        `The ${deps.provider.id} provider cannot create nodes`,
        'Create the machine yourself, then add it by its id or address.',
      );
    // A node set up by infra/node/bootstrap.sh (it reads ANCILE_MODEL) serves
    // only with a key: it gets the one the Controller sends, never another.
    const bootstrapped = 'ANCILE_MODEL' in req.spec.env;
    if (bootstrapped && !deps.nodeToken)
      return apiError(
        c,
        422,
        'node.needs_token',
        'The Controller has no node key to give the new node',
        'Set CONTROLLER_NODE_TOKEN in .env, restart the Controller, then create the node again.',
      );
    const spec = bootstrapped
      ? { ...req.spec, env: { ...req.spec.env, ANCILE_NODE_API_KEY: deps.nodeToken as string } }
      : req.spec;
    const known = await store.findOperationByKey(req.idempotency_key);
    if (known) return c.json({ operation_id: known.id, node_id: known.node_id, replayed: true }, 202);
    let seen: Awaited<ReturnType<typeof create>>;
    try {
      seen = await create({ ...spec, name: req.name }, req.idempotency_key);
    } catch (err) {
      if (err instanceof ProviderError)
        return apiError(
          c,
          422,
          `provider.${err.error.code}`,
          err.error.provider_message,
          err.error.suggestion,
        );
      throw err;
    }
    const node = await register(
      store,
      deps.provider,
      {
        provider_ref: seen.ref,
        name: req.name,
        ...(req.served_models && { served_models: req.served_models }),
        ...(req.storage_rate_month !== undefined && { storage_rate_month: req.storage_rate_month }),
      },
      now(),
    );
    await store.putNode({ ...node, desired_state: 'running' });
    const at = now();
    let op = createOperation({
      id: newId('opn'),
      nodeId: node.id,
      action: 'create',
      requestedBy: 'core',
      reason: req.reason ?? null,
      traceId: c.get('traceId'),
      now: at,
      detail: `Create ${req.name} (${req.spec.gpu_count > 1 ? `${req.spec.gpu_count}× ` : ''}${req.spec.gpu_type_id}) requested`,
    });
    op = advance(op, 'acknowledged', `The provider created it as ${seen.ref}.`, at);
    await store.putOperation(op, req.idempotency_key);
    const log = componentLogger('operations', op.trace_id);
    void runOperation(op.id, req.idempotency_key, deps).catch((err) =>
      log.error({ err }, 'executor crashed'),
    );
    return c.json({ operation_id: op.id, node_id: node.id }, 202);
  });

  app.delete('/nodes/:id', async (c) => {
    const id = c.req.param('id');
    if (await store.liveOperationFor(id))
      return apiError(
        c,
        409,
        'node.busy',
        'This node has an operation in progress',
        'Wait for it to confirm or time out, then remove the node.',
      );
    return (await store.deleteNode(id))
      ? c.body(null, 204)
      : apiError(c, 404, 'node.not_found', 'No such node', 'Refresh the node list.');
  });

  app.get('/nodes/:id/operations', async (c) => {
    const limit = Math.min(Number(c.req.query('limit') ?? 10) || 10, 50);
    return c.json({ items: await store.listOperations(c.req.param('id'), limit) });
  });

  // ---- CM2: waking and stopping a machine on your network --------------
  const localNode = async (id: string) => {
    const node = await store.getNode(id);
    return node && node.provider === 'local' ? node : null;
  };
  const wakeView = async (node: NodeRecord): Promise<WakeSettings> => {
    const w = await store.getWake(node.id);
    const host = hostOf(node.provider_ref)?.host ?? null;
    return {
      mac: w?.mac ?? null,
      broadcast: w?.broadcast ?? null,
      ssh: w?.ssh ?? null,
      ssh_key_loaded: !!deps.sshKeys?.has(node.id),
      subnet: subnetOf(host, (deps.interfaces ?? realInterfaces)()),
      host,
    };
  };
  const notLocal = (c: Parameters<typeof apiError>[0]) =>
    apiError(
      c,
      404,
      'node.not_local',
      'Only a machine on your network can be woken from here',
      'Pods are started and stopped by their provider; use Start and Stop on the node.',
    );

  app.get('/nodes/:id/wake', async (c) => {
    const node = await localNode(c.req.param('id'));
    if (!node) return notLocal(c);
    return c.json(await wakeView(node));
  });
  app.put('/nodes/:id/wake', async (c) => {
    const node = await localNode(c.req.param('id'));
    if (!node || !deps.sshKeys) return notLocal(c);
    const parsed = WakeSettingsInput.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      const mac = parsed.error.issues.some((i) => i.path[0] === 'mac');
      return apiError(
        c,
        422,
        mac ? 'wake.mac_invalid' : 'request.invalid',
        mac ? 'That is not a MAC address' : 'Those wake settings were not in the expected shape',
        mac
          ? 'Use six pairs of hex digits, like 3c:7c:3f:1a:2b:4d. It is on the machine, in its network settings.'
          : 'Send {mac, broadcast, ssh}.',
        { context: { issues: parsed.error.issues } },
      );
    }
    const w = parsed.data;
    const empty = !w.mac && !w.ssh;
    await store.putWake(
      node.id,
      empty
        ? null
        : {
            mac: w.mac ? w.mac.toLowerCase().replaceAll('-', ':') : null,
            broadcast: w.broadcast,
            ssh: w.ssh,
          },
    );
    if (!w.ssh) deps.sshKeys.delete(node.id);
    store.events.emit('event', { type: 'node', node });
    return c.json(await wakeView(node));
  });
  // The key is held in memory only, never stored, logged or returned.
  app.put('/nodes/:id/ssh-key', async (c) => {
    const node = await localNode(c.req.param('id'));
    if (!node || !deps.sshKeys) return notLocal(c);
    const parsed = SshKeyRequest.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success)
      return apiError(
        c,
        422,
        'wake.ssh_key_invalid',
        'That does not look like an SSH private key',
        'Paste the whole private key file, from its BEGIN line to its END line.',
      );
    deps.sshKeys.set(node.id, parsed.data.private_key);
    return c.body(null, 204);
  });
  app.delete('/nodes/:id/ssh-key', async (c) => {
    deps.sshKeys?.delete(c.req.param('id'));
    return c.body(null, 204);
  });

  app.get('/nodes/:id', async (c) => {
    const node = await store.getNode(c.req.param('id'));
    if (!node) return apiError(c, 404, 'node.not_found', 'No such node', 'Refresh the node list.');
    return c.json(publicNode(node));
  });

  app.post('/nodes/:id/actions', async (c) => {
    const parsed = ActionRequest.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return apiError(
        c,
        422,
        'request.invalid',
        'The action request was not in the expected shape',
        'Send {action, idempotency_key} with an 8+ character key.',
        {
          context: { issues: parsed.error.issues },
        },
      );
    }
    const { action, idempotency_key, reason, idle_grace_minutes } = parsed.data;
    const nodeId = c.req.param('id');
    const node = await store.getNode(nodeId);
    if (!node) return apiError(c, 404, 'node.not_found', 'No such node', 'Refresh the node list.');

    const idem = resolveIdempotency(await store.findOperationByKey(idempotency_key), nodeId, action);
    if (idem.kind === 'replay') return c.json({ operation_id: idem.op.id, replayed: true }, 202);
    if (idem.kind === 'conflict') {
      return apiError(
        c,
        409,
        'operation.idempotency_conflict',
        'That idempotency key was already used for a different action',
        'Generate a new key for each distinct request.',
      );
    }

    let op = createOperation({
      id: newId('opn'),
      nodeId,
      action,
      requestedBy: 'core',
      reason: reason ?? null,
      traceId: c.get('traceId'),
      now: now(),
    });
    const check = precheck(action, node.observed_state, Boolean(await store.liveOperationFor(nodeId)));
    if (!check.ok) {
      op = advance(op, 'failed', check.error.provider_message, now(), check.error);
      await store.putOperation(op, idempotency_key);
      return c.json({ operation_id: op.id }, 202);
    }
    if (check.noop) {
      op = advance(op, 'confirmed', check.detail, now());
      await store.putOperation(op, idempotency_key);
      return c.json({ operation_id: op.id }, 202);
    }
    await store.putOperation(op, idempotency_key);
    // CM3: a wake you asked for is left alone by the idle rule until your first request.
    if (action === 'start' && idle_grace_minutes) deps.grace?.set(nodeId, idle_grace_minutes, now());
    const log = componentLogger('operations', op.trace_id);
    void runOperation(op.id, idempotency_key, deps).catch((err) => log.error({ err }, 'executor crashed'));
    return c.json({ operation_id: op.id }, 202);
  });

  app.get('/operations/:id', async (c) => {
    const op = await store.getOperation(c.req.param('id'));
    if (!op)
      return apiError(
        c,
        404,
        'operation.not_found',
        'No such operation',
        'It may have been pruned; check the node instead.',
      );
    return c.json(op);
  });

  app.get('/operations/:id/stream', async (c) => {
    const id = c.req.param('id');
    const first = await store.getOperation(id);
    if (!first) return apiError(c, 404, 'operation.not_found', 'No such operation', 'Check the id.');
    return streamSSE(c, async (stream) => {
      let sent = 0;
      const push = async (op: NonNullable<typeof first>) => {
        for (; sent < op.timeline.length; sent++) {
          await stream.writeSSE({
            id: String(sent),
            event: 'step',
            data: JSON.stringify({ ...op.timeline[sent], operation_id: op.id }),
          });
        }
        if (isTerminal(op.status)) await stream.writeSSE({ event: 'done', data: JSON.stringify(op) });
      };
      const resume = Number(c.req.header('last-event-id'));
      if (Number.isInteger(resume) && resume >= 0) sent = Math.min(resume + 1, first.timeline.length);
      await push(first);
      if (isTerminal(first.status)) return;
      await new Promise<void>((resolve) => {
        const onEvent = (e: StoreEvent) => {
          if (e.type !== 'operation' || e.op.id !== id) return;
          void push(e.op).then(() => {
            if (isTerminal(e.op.status)) done();
          });
        };
        const done = () => {
          store.events.off('event', onEvent);
          resolve();
        };
        store.events.on('event', onEvent);
        stream.onAbort(done);
      });
    });
  });

  app.get('/events', (c) =>
    streamSSE(c, async (stream) => {
      let seq = 0;
      await new Promise<void>((resolve) => {
        const onEvent = (e: StoreEvent) => {
          const data =
            e.type === 'operation'
              ? {
                  type: 'node.operation',
                  operation_id: e.op.id,
                  node_id: e.op.node_id,
                  action: e.op.action,
                  status: e.op.status,
                  detail: e.op.timeline.at(-1)?.detail ?? '',
                }
              : e.type === 'node'
                ? { type: 'node.updated', node: publicNode(e.node) }
                : { type: 'notice', level: e.level, title: e.title, body: e.body };
          void stream.writeSSE({
            id: String(++seq),
            data: JSON.stringify({ ...data, seq, at: new Date().toISOString() }),
          });
        };
        store.events.on('event', onEvent);
        const heartbeat = setInterval(() => void stream.writeSSE({ event: 'ping', data: '' }), 15_000);
        stream.onAbort(() => {
          clearInterval(heartbeat);
          store.events.off('event', onEvent);
          resolve();
        });
      });
    }),
  );

  app.get('/costs', async (c) => {
    const month = c.req.query('month') ?? monthOf(now());
    if (!/^\d{4}-\d{2}$/.test(month))
      return apiError(c, 422, 'request.invalid', 'month must be YYYY-MM', 'For example ?month=2026-10.');
    const nodes = await store.listNodes();
    // The cap shown is the one you set (a cost_cap rule); else any deployment cap; 0 is none.
    const capRule = (await store.listRules()).find((r) => r.kind === 'cost_cap' && r.enabled);
    const ruleCap = Number((capRule?.config as { monthly_usd?: number } | undefined)?.monthly_usd);
    const summary = computeCosts({
      month,
      now: now(),
      cap: Number.isFinite(ruleCap) && ruleCap > 0 ? ruleCap : deps.costCapUsd,
      intervals: await store.intervals(),
      nodes: nodes.map((n) => ({
        nodeId: n.id,
        hourlyRate: n.hourly_rate,
        storageRateMonth: n.storage_rate_month,
        createdAt: n.createdAt,
        terminatedAt: n.terminatedAt,
        runningNow: n.observed_state === 'running',
      })),
    });
    return c.json(summary);
  });

  app.get('/rules', async (c) => c.json({ items: await store.listRules() }));

  app.post('/rules', async (c) => {
    const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
    const parsed = Rule.safeParse({ ...body, id: body?.id ?? newId('rul') });
    if (!parsed.success)
      return apiError(
        c,
        422,
        'rule.invalid',
        'The rule is not valid',
        'Check the kind and its config fields.',
        { context: { issues: parsed.error.issues } },
      );
    if (parsed.data.kind === 'schedule') {
      try {
        const { parseCron } = await import('../rules/schedule');
        parseCron(parsed.data.config.cron);
        new Intl.DateTimeFormat('en-US', { timeZone: parsed.data.config.tz });
      } catch (err) {
        return apiError(
          c,
          422,
          'rule.invalid_schedule',
          'The schedule could not be read',
          String((err as Error).message),
        );
      }
    }
    await store.putRule(parsed.data);
    return c.json(parsed.data, 201);
  });

  app.delete('/rules/:id', async (c) =>
    (await store.deleteRule(c.req.param('id')))
      ? c.body(null, 204)
      : apiError(c, 404, 'rule.not_found', 'No such rule', 'Refresh the rules list.'),
  );

  const RouteBody = z.object({
    alias: z.string().min(1),
    targets: z
      .array(
        z.object({
          node_id: z.string().optional(),
          upstream: z.string().url().optional(),
          weight: z.number().optional(),
          max_queue_s: z.number().optional(),
        }),
      )
      .min(1),
    policy: z.record(z.string(), z.unknown()).default({}),
  });
  app.get('/routes', async (c) => c.json({ items: await store.listRoutes() }));
  app.put('/routes/:alias', async (c) => {
    const parsed = RouteBody.safeParse({
      ...(await c.req.json().catch(() => ({}))),
      alias: c.req.param('alias'),
    });
    if (!parsed.success)
      return apiError(
        c,
        422,
        'route.invalid',
        'The route is not valid',
        'Each route needs at least one target with node_id or upstream.',
      );
    await store.putRoute(parsed.data);
    return c.json(parsed.data);
  });

  return app;
}
