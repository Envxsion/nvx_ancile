/**
 * The Controller contract (DESIGN.md §4.3). The Controller is a separate
 * deployable; this file is the whole surface Ancile depends on. Anything
 * that passes services/controller/test/contract can stand in for it.
 *
 * Data plane:    OpenAI-compatible /v1/* (model name = route alias)
 * Control plane: /control/v1/*
 */
import { z } from 'zod';
import { VllmChoice } from './openrouter';

/** The vLLM choice and its environment are part of the Controller's contract too. */
export { memoryEstimateGb, VllmChoice, VllmQuant, vllmEnv, vramFit } from './openrouter';

import { OperationStatus } from './events';

export const CONTROLLER_CONTRACT_VERSION = '1.0.0';

export const NodeState = z.enum([
  'creating',
  'starting',
  'running',
  'stopping',
  'stopped',
  'terminating',
  'terminated',
  'error',
  'unknown',
]);
export type NodeState = z.infer<typeof NodeState>;

export const NodeAction = z.enum(['start', 'stop', 'restart', 'terminate']);
export type NodeAction = z.infer<typeof NodeAction>;

export const ComputeNode = z.object({
  id: z.string(),
  provider: z.string(),
  provider_ref: z.string(),
  name: z.string(),
  gpu_type: z.string(),
  region: z.string().nullable(),
  observed_state: NodeState,
  desired_state: NodeState,
  endpoint_url: z.string().nullable(),
  served_models: z.array(z.string()),
  hourly_rate: z.number().nonnegative(),
  storage_rate_month: z.number().nonnegative(),
  healthy: z.boolean(),
  last_activity_at: z.string().nullable(),
  /**
   * CM2: a machine on your network that NVX Ancile can wake (a MAC address is
   * set) or put to sleep (an SSH stop command and its key). Absent for pods.
   */
  wake: z.object({ can_wake: z.boolean(), can_stop: z.boolean() }).optional(),
});
export type ComputeNode = z.infer<typeof ComputeNode>;

export const OperationStep = z.object({
  status: OperationStatus,
  at: z.string(),
  /** In the provider's own words where we have them. */
  detail: z.string(),
});

export const OperationError = z.object({
  code: z.string(),
  provider_message: z.string(),
  /** A concrete next step, e.g. "No A100 capacity in EU-RO-1. Try EU-SE-1 or an H100." */
  suggestion: z.string(),
});

export const Operation = z.object({
  id: z.string(),
  node_id: z.string(),
  action: z.union([NodeAction, z.literal('create')]),
  status: OperationStatus,
  timeline: z.array(OperationStep),
  requested_by: z.string(),
  reason: z.string().nullable(),
  error: OperationError.nullable(),
  trace_id: z.string(),
  created_at: z.string(),
  updated_at: z.string(),
});
export type Operation = z.infer<typeof Operation>;

/**
 * Create a new node at the provider (a RunPod pod) and manage it. Optional:
 * a provider that cannot create answers 501 (provider.cannot_create).
 */
export const CreateNodeSpec = z.object({
  /** The provider's GPU type id, e.g. "NVIDIA RTX A6000". */
  gpu_type_id: z.string().min(1).max(120),
  gpu_count: z.number().int().min(1).max(8).default(1),
  /** A container image, or a provider template id; one of them. */
  image: z.string().min(1).max(300).optional(),
  template_id: z.string().min(1).max(120).optional(),
  /** Data centre / region id, e.g. "EU-RO-1". Absent: the provider chooses. */
  region: z.string().min(1).max(60).optional(),
  cloud: z.enum(['secure', 'community']).default('secure'),
  container_disk_gb: z.number().int().min(5).max(2_000).default(40),
  /** A persistent volume at /workspace; 0 for none. RunPod's smallest is 10 GB. */
  volume_gb: z
    .number()
    .int()
    .max(4_000)
    .refine((v) => v === 0 || v >= 10, 'A volume is 0 (none) or at least 10 GB.')
    .default(0),
  /** "8000/http" style; the first http port serves the OpenAI-compatible API. */
  ports: z
    .array(z.string().regex(/^\d{2,5}\/(http|tcp)$/))
    .max(10)
    .default(['8000/http']),
  env: z.record(z.string().regex(/^[A-Z_][A-Z0-9_]*$/), z.string().max(4_000)).default({}),
  /** Arguments for the image's entrypoint, e.g. vLLM's ["--model", "Qwen/…", "--port", "8000"]. */
  command: z.array(z.string().max(1_000)).max(50).optional(),
  /**
   * Replaces the image's own entrypoint, e.g. ["bash", "-c", "…"] to run the
   * node bootstrap inside the vLLM image. Absent: the image's entrypoint.
   */
  entrypoint: z.array(z.string().max(2_000)).max(10).optional(),
  /**
   * The model and precision for a node set up by the bootstrap: becomes its
   * ANCILE_MODEL and ANCILE_VLLM_ARGS (vllmEnv). Values already in env win.
   */
  vllm: VllmChoice.optional(),
});
export type CreateNodeSpec = z.infer<typeof CreateNodeSpec>;

export const CreateNodeRequest = z.object({
  name: z.string().min(1).max(120),
  spec: CreateNodeSpec,
  idempotency_key: z.string().min(8).max(200),
  served_models: z.array(z.string().min(1).max(200)).max(50).optional(),
  storage_rate_month: z.number().nonnegative().max(100_000).optional(),
  reason: z.string().max(500).optional(),
});

/**
 * GET/PUT/DELETE /control/v1/provider: which provider manages nodes.
 * `fake` is sample nodes (nothing connected). The RunPod key is given with
 * PUT, checked against RunPod first, and held only in memory.
 */
export const ProviderStatus = z.object({
  kind: z.string(),
  connected: z.boolean(),
  detail: z.string(),
});
export type ProviderStatus = z.infer<typeof ProviderStatus>;
export const ConnectProviderRequest = z.object({
  kind: z.literal('runpod'),
  api_key: z.string().trim().min(8).max(400),
});

/** The node bootstrap on this repository's main branch (infra/node/bootstrap.sh). */
export const NODE_BOOTSTRAP_URL =
  'https://raw.githubusercontent.com/Envxsion/nvx_ancile/main/infra/node/bootstrap.sh';
/** The image Ancile starts vLLM nodes from; the bootstrap uses its vLLM. */
export const NODE_IMAGE = 'vllm/vllm-openai:v0.11.0';
/** Fetches and runs the bootstrap: curl when the image has it, Python otherwise. */
export const NODE_START_SCRIPT = `(curl -fsSL ${NODE_BOOTSTRAP_URL} || python3 -c 'import sys,urllib.request; sys.stdout.write(urllib.request.urlopen(sys.argv[1]).read().decode())' ${NODE_BOOTSTRAP_URL}) | bash`;

/**
 * GET /control/v1/node-setup: what a pod set up by hand needs (start
 * command and environment), so its key matches the one the Controller
 * sends. `node_token` is null when CONTROLLER_NODE_TOKEN is not set.
 */
export const NodeSetup = z.object({
  start_command: z.string(),
  env: z.record(z.string(), z.string()),
  node_token: z.string().nullable(),
});
export type NodeSetup = z.infer<typeof NodeSetup>;

/**
 * CM3: minutes after a wake you asked for during which the idle rule leaves
 * the node alone, until its first request (you are still typing).
 */
export const WAKE_GRACE_MINUTES = 10;

export const ActionRequest = z.object({
  action: NodeAction,
  idempotency_key: z.string().min(8),
  reason: z.string().optional(),
  /** start only: the idle rule waits this long, or until the first request (WAKE_GRACE_MINUTES). */
  idle_grace_minutes: z.number().int().min(0).max(60).optional(),
});

/* ---- CM2: waking and stopping a machine on your network ----------------- */

/** Six pairs of hex digits, split by colons or hyphens (aa:bb:cc:dd:ee:ff). */
export const MAC_ADDRESS = /^[0-9a-f]{2}([:-])[0-9a-f]{2}(\1[0-9a-f]{2}){4}$/i;
/** A host name or IPv4 address; never starts with "-", so it can't be read as an ssh option. */
const SSH_HOST = /^(?!-)[A-Za-z0-9.-]{1,253}$/;
const SSH_USER = /^(?!-)[A-Za-z0-9_][A-Za-z0-9_.-]{0,63}$/;

export const WakeSsh = z.object({
  host: z.string().trim().regex(SSH_HOST, 'A host name or IP address.'),
  port: z.number().int().min(1).max(65_535).default(22),
  user: z.string().trim().regex(SSH_USER, 'A user name on the machine.'),
  /** Run on the machine to stop it, e.g. "sudo systemctl suspend". */
  command: z.string().trim().min(1).max(500),
});
export type WakeSsh = z.infer<typeof WakeSsh>;

/** PUT /control/v1/nodes/:id/wake: local nodes only. The SSH key is sent apart (ssh-key). */
export const WakeSettingsInput = z.object({
  mac: z.string().trim().regex(MAC_ADDRESS, 'Six pairs of hex digits, like 3c:7c:3f:1a:2b:4d.').nullable(),
  /** Where the packet goes: the network's broadcast address. Absent: 255.255.255.255. */
  broadcast: z.ipv4().nullable().default(null),
  ssh: WakeSsh.nullable().default(null),
});
export type WakeSettingsInput = z.infer<typeof WakeSettingsInput>;

export const WakeSettings = z.object({
  mac: z.string().nullable(),
  broadcast: z.string().nullable(),
  ssh: WakeSsh.nullable(),
  /** The Controller holds the SSH key in memory; Core gives it again after a restart. */
  ssh_key_loaded: z.boolean(),
  /** Whether the machine's address shares a network with the Controller (wake packets don't cross routers). */
  subnet: z.enum(['same', 'other', 'unknown']),
  /** The machine's address, from its URL. */
  host: z.string().nullable(),
});
export type WakeSettings = z.infer<typeof WakeSettings>;

/** PUT /control/v1/nodes/:id/ssh-key: held only in memory. Never logged, never returned. */
export const SshKeyRequest = z.object({ private_key: z.string().min(40).max(20_000) });

export const CostSummary = z.object({
  month: z.string(),
  nodes: z.array(
    z.object({
      node_id: z.string(),
      hourly_rate: z.number(),
      hours_this_month: z.number(),
      compute_cost: z.number(),
      storage_cost: z.number(),
      projected_month_cost: z.number(),
    }),
  ),
  total_to_date: z.number(),
  projected_total: z.number(),
  cap: z.number().nullable(),
});
export type CostSummary = z.infer<typeof CostSummary>;

/** Days of the week, Monday first (the British week). */
export const Weekday = z.enum(['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun']);
export type Weekday = z.infer<typeof Weekday>;
export const WEEKDAYS = Weekday.options;

/** Which nodes a rule acts on: every node, or the chosen ones. */
export const RuleNodes = z.array(z.string()).min(1).or(z.literal('*'));

export const Rule = z.discriminatedUnion('kind', [
  z.object({
    id: z.string(),
    kind: z.literal('idle_timeout'),
    enabled: z.boolean(),
    config: z.object({
      node_ids: RuleNodes,
      idle_minutes: z.number().int().min(5),
    }),
  }),
  z.object({
    id: z.string(),
    kind: z.literal('schedule'),
    enabled: z.boolean(),
    config: z.object({
      node_ids: RuleNodes,
      cron: z.string(),
      action: NodeAction,
      tz: z.string(),
      /**
       * Only on these days, in the rule's time zone, on top of the cron.
       * Absent means every day the cron allows (rules saved before this
       * field existed keep working unchanged).
       */
      weekdays: z.array(Weekday).min(1).optional(),
    }),
  }),
  z.object({
    id: z.string(),
    kind: z.literal('cost_cap'),
    enabled: z.boolean(),
    config: z.object({
      monthly_usd: z.number().positive(),
      on_reach: z.enum(['stop_nodes', 'block_routing', 'notify_only']),
      /** Which nodes "stop_nodes" stops. Absent means every node. Spend always counts every node. */
      node_ids: RuleNodes.optional(),
    }),
  }),
]);
export type Rule = z.infer<typeof Rule>;

/** Data-plane error bodies Core must understand. */
export const ControllerRoutingError = z.object({
  error: z.object({
    code: z.enum(['node_waking', 'queue_full', 'cost_cap', 'route_unknown', 'node_failed']),
    message: z.string(),
    eta_s: z.number().nullable().optional(),
    node_id: z.string().optional(),
    /** node_waking: 'loading' once the node is up but its server does not list the model yet. */
    phase: z.enum(['starting', 'loading']).optional(),
  }),
});
