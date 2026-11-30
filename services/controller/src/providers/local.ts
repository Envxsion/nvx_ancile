/**
 * ------------------------------------------------------------------
 *  Title    |  Local network provider
 *  Ref      |  DESIGN.md §7.3 · ROADMAP.md Phase 5 · roadmap CM2
 *  ID       |  controller
 * ------------------------------------------------------------------
 *  Purpose  |  The free path: a GPU box you already own (Ollama, vLLM,
 *           |  LM Studio or any OpenAI-compatible server on your LAN)
 *           |  becomes a node with routing, queueing and the idle
 *           |  rule, at no hourly cost. With a MAC address it can be
 *           |  woken (wake-on-LAN), and with a stop command over SSH
 *           |  put back to sleep, so the idle rule saves power.
 *  How      |  Nodes come from CONTROLLER_LOCAL_NODES, a JSON list of
 *           |  {name, url, gpu?, models?}. `url` is the OpenAI base
 *           |  (…/v1). State is read by probing, cheapest first:
 *           |    vLLM    GET {root}/health        200 when serving
 *           |    any     GET {base}/models        lists served models
 *           |    Ollama  GET {root}/api/version   200 when running
 *           |  Reachable is running; unreachable is stopped (Asleep in
 *           |  the app when it can be woken).
 *           |  start: the magic packet to the network's broadcast
 *           |  address, port 9. stop: the command over SSH, with the
 *           |  key the Controller holds in memory. A wait that runs out
 *           |  is explained: the machine never answered (MAC address,
 *           |  wake-on-LAN off, another network), or it answered but
 *           |  its model server did not start.
 *  Note     |  Without a MAC address or a stop command, actions fail
 *           |  with a suggestion to do it on the machine itself.
 *           |  TODO(phase-6): Pro seam.
 * ------------------------------------------------------------------
 */

import type { NodeAction } from '@nvx/contracts/controller';
import { z } from 'zod';
import {
  type ActionAck,
  type ComputeProvider,
  type OperationError,
  ProviderError,
  type ProviderNode,
} from './types';
import {
  hostOf,
  type Iface,
  type LocalWake,
  magicPacket,
  realInterfaces,
  realSsh,
  realTcpProbe,
  realUdp,
  type SshKeys,
  type SshRunner,
  subnetOf,
  type TcpProbe,
  type UdpSender,
} from './wake';

export const LocalNodeSpec = z.object({
  name: z.string().min(1),
  url: z.string().url(),
  gpu: z.string().default('Local GPU'),
  models: z.array(z.string()).default([]),
});
export type LocalNodeSpec = z.infer<typeof LocalNodeSpec>;

export function parseLocalNodes(raw: string | undefined): LocalNodeSpec[] {
  if (!raw?.trim()) return [];
  return z.array(LocalNodeSpec).parse(JSON.parse(raw));
}

const rootOf = (base: string) => base.replace(/\/+$/, '').replace(/\/v1$/, '');

/** Wake-on-LAN listens on UDP 9 (discard) by convention. */
export const WAKE_PORT = 9;
const ALL_HOSTS = '255.255.255.255';
/** A machine resuming from sleep and starting its server: minutes, not a pod's quarter of an hour. */
export const LOCAL_WAKE_WAIT_MS = 5 * 60_000;
export const LOCAL_STOP_WAIT_MS = 3 * 60_000;

/** Where the node's settings live in the app, for every suggestion. */
const settingsOf = (name: string) => `Settings → Models → ${name} → Wake and stop`;

export interface LocalWakeDeps {
  /** The node's wake settings and id (the SSH key is kept by node id), by provider ref. */
  lookup: (ref: string) => Promise<{ nodeId: string; wake: LocalWake | null } | null>;
  keys: SshKeys;
  udp?: UdpSender;
  tcp?: TcpProbe;
  ssh?: SshRunner;
  interfaces?: () => Iface[];
}

export class LocalNetworkProvider implements ComputeProvider {
  readonly id = 'local';
  private readonly f: typeof fetch;
  private readonly timeoutMs: number;
  private readonly wakeDeps: LocalWakeDeps | null;

  constructor(
    readonly specs: LocalNodeSpec[],
    opts: { fetch?: typeof fetch; timeoutMs?: number; wake?: LocalWakeDeps } = {},
  ) {
    this.f = opts.fetch ?? fetch;
    this.timeoutMs = opts.timeoutMs ?? 2_500;
    this.wakeDeps = opts.wake ?? null;
  }

  private spec(ref: string): LocalNodeSpec {
    const s = this.specs.find((x) => x.url === ref);
    if (!s)
      throw new ProviderError(
        {
          code: 'not_found',
          provider_message: `No local node is configured at ${ref}.`,
          suggestion: 'Add it to CONTROLLER_LOCAL_NODES in .env, then restart NVX Ancile.',
        },
        404,
        false,
      );
    return s;
  }

  private async get(url: string, signal?: AbortSignal): Promise<Response | null> {
    const timeout = AbortSignal.timeout(this.timeoutMs);
    try {
      const res = await this.f(url, { signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
      return res.ok ? res : null;
    } catch {
      return null;
    }
  }

  /** Probe the server: which models it serves, or null when it does not answer. */
  async probe(spec: LocalNodeSpec, signal?: AbortSignal): Promise<string[] | null> {
    const base = spec.url.replace(/\/+$/, '');
    const models = await this.get(`${base}/models`, signal);
    if (models) {
      const body = (await models.json().catch(() => ({}))) as { data?: { id?: string }[] };
      return (body.data ?? []).map((m) => String(m.id ?? '')).filter(Boolean);
    }
    const root = rootOf(base);
    if (await this.get(`${root}/health`, signal)) return spec.models;
    if (await this.get(`${root}/api/version`, signal)) return spec.models;
    return null;
  }

  async getNode(ref: string, signal?: AbortSignal): Promise<ProviderNode> {
    const spec = this.spec(ref);
    const served = await this.probe(spec, signal);
    return {
      ref,
      name: spec.name,
      state: served ? 'running' : 'stopped',
      gpuType: spec.gpu,
      hourlyRate: 0,
      region: 'Local network',
      endpointUrl: served ? spec.url.replace(/\/+$/, '') : null,
      servedModels: served?.length ? served : spec.models,
      raw: { probed: served !== null },
    };
  }

  private async wakeOf(ref: string) {
    return this.wakeDeps ? await this.wakeDeps.lookup(ref) : null;
  }

  /** Whether the machine shares a network with this one, from its URL. */
  subnet(spec: LocalNodeSpec): 'same' | 'other' | 'unknown' {
    const at = hostOf(spec.url);
    return subnetOf(at?.host ?? null, (this.wakeDeps?.interfaces ?? realInterfaces)());
  }

  private manual(spec: LocalNodeSpec, action: NodeAction): ProviderError {
    const canSet = this.wakeDeps !== null;
    return new ProviderError(
      {
        code: 'manual_node',
        provider_message: `${spec.name} is a machine on your network; NVX Ancile cannot ${action} it.`,
        suggestion:
          action === 'start' || action === 'restart'
            ? `Turn ${spec.name} on and start Ollama or vLLM on it. NVX Ancile notices within a minute.${canSet && action === 'start' ? ` To wake it from here, add its MAC address in ${settingsOf(spec.name)}.` : ''}`
            : `Stop the model server on ${spec.name} yourself, or leave it: a local node costs nothing per hour.${canSet && action === 'stop' ? ` To put it to sleep from here, add a stop command in ${settingsOf(spec.name)}.` : ''}`,
      },
      null,
      false,
    );
  }

  async action(ref: string, action: NodeAction): Promise<ActionAck> {
    const spec = this.spec(ref);
    const found = await this.wakeOf(ref);
    const wake = found?.wake ?? null;
    if (action === 'start' && wake?.mac) return this.sendWake(spec, wake);
    if (action === 'stop' && wake?.ssh && found) return this.runStop(spec, found.nodeId, wake);
    throw this.manual(spec, action);
  }

  private async sendWake(spec: LocalNodeSpec, wake: LocalWake): Promise<ActionAck> {
    const mac = wake.mac as string;
    const to = wake.broadcast ?? ALL_HOSTS;
    try {
      await (this.wakeDeps?.udp ?? realUdp).send(magicPacket(mac), to, WAKE_PORT);
    } catch (err) {
      throw new ProviderError(
        {
          code: 'wake_send_failed',
          provider_message: `The wake packet for ${spec.name} could not be sent (${(err as Error).message ?? 'network error'}).`,
          suggestion: `Check that this computer is connected to the network ${spec.name} is on, then try again.`,
        },
        null,
        true,
      );
    }
    const other = !wake.broadcast && this.subnet(spec) === 'other';
    return {
      accepted: true,
      state: 'starting',
      detail: other
        ? `Wake packet sent to ${mac}. ${spec.name} is on another network, so the packet may not reach it.`
        : `Wake packet sent to ${mac}${wake.broadcast ? ` through ${wake.broadcast}` : ''}.`,
    };
  }

  private async runStop(spec: LocalNodeSpec, nodeId: string, wake: LocalWake): Promise<ActionAck> {
    const ssh = wake.ssh as NonNullable<LocalWake['ssh']>;
    const key = this.wakeDeps?.keys.get(nodeId);
    if (!key)
      throw new ProviderError(
        {
          code: 'ssh_key_missing',
          provider_message: `${spec.name} has a stop command, but no SSH key is loaded for it.`,
          suggestion: `Save its key again in ${settingsOf(spec.name)}.`,
        },
        null,
        false,
      );
    const r = await (this.wakeDeps?.ssh ?? realSsh)(ssh, key);
    if (r.missing)
      throw new ProviderError(
        {
          code: 'ssh_missing',
          provider_message: `The stop command for ${spec.name} needs ssh, and this computer has none.`,
          suggestion: 'Install OpenSSH on the computer the Controller runs on, then try again.',
        },
        null,
        false,
      );
    if (r.refused)
      throw new ProviderError(
        {
          code: 'ssh_refused',
          provider_message: `${spec.name} turned down the SSH sign-in for its stop command.`,
          suggestion: `The key may have been changed on ${spec.name}. Save its current key in ${settingsOf(spec.name)}.`,
        },
        null,
        false,
      );
    if (r.unreachable)
      throw new ProviderError(
        {
          code: 'ssh_unreachable',
          provider_message: `${spec.name} did not answer on SSH (${ssh.host}, port ${ssh.port}).`,
          suggestion: `Check that ${spec.name} is on and that SSH is turned on, then try again.`,
        },
        null,
        true,
      );
    // 0 is done; 255 without a refusal is the connection closing as the machine
    // goes to sleep; null is a command still running after 30 s (a suspend
    // that never hangs up). Anything else is the command's own failure.
    if (r.code !== 0 && r.code !== 255 && r.code !== null)
      throw new ProviderError(
        {
          code: 'ssh_failed',
          provider_message: `The stop command on ${spec.name} failed (exit ${r.code})${r.detail ? `: ${r.detail}` : '.'}`,
          suggestion: `Run "${ssh.command}" on ${spec.name} yourself to see why, or change it in ${settingsOf(spec.name)}.`,
        },
        null,
        false,
      );
    return { accepted: true, state: 'stopping', detail: `Stop command sent to ${spec.name} over SSH.` };
  }

  async waitBudgetMs(ref: string, action: NodeAction): Promise<number | null> {
    const wake = (await this.wakeOf(ref))?.wake;
    if (action === 'start' && wake?.mac) return LOCAL_WAKE_WAIT_MS;
    if (action === 'stop' && wake?.ssh) return LOCAL_STOP_WAIT_MS;
    return null;
  }

  async explain(ref: string, action: NodeAction, signal?: AbortSignal): Promise<OperationError | null> {
    const spec = this.spec(ref);
    const wake = (await this.wakeOf(ref))?.wake ?? null;
    const at = hostOf(spec.url);
    const minutes = Math.round((action === 'stop' ? LOCAL_STOP_WAIT_MS : LOCAL_WAKE_WAIT_MS) / 60_000);
    if (action === 'stop')
      return {
        code: 'stop_no_effect',
        provider_message: `${spec.name} still answers ${minutes} min after its stop command.`,
        suggestion: `Check that "${wake?.ssh?.command ?? 'the command'}" stops it when you run it on ${spec.name}.`,
      };
    if (action !== 'start' || !wake?.mac || !at) return null;
    if (signal?.aborted) return null;
    const answer = await (this.wakeDeps?.tcp ?? realTcpProbe)(at.host, at.port, 3_000);
    if (answer === 'refused' || answer === 'open')
      return {
        code: 'server_not_started',
        provider_message: `${spec.name} woke, but its model server did not start within ${minutes} min.`,
        suggestion: `Start Ollama or vLLM on ${spec.name}, or set it to start when the machine does. Requests go through as soon as it answers.`,
      };
    const other = !wake.broadcast && this.subnet(spec) === 'other';
    return {
      code: other ? 'wake_other_network' : 'wake_no_answer',
      provider_message: other
        ? `${spec.name} did not wake. It is on another network (${at.host}), and wake packets don't cross routers.`
        : `${spec.name} did not wake within ${minutes} min.`,
      suggestion: other
        ? `Set the broadcast address of ${spec.name}'s network (for example ${at.host.replace(/\.\d+$/, '.255')}) in ${settingsOf(spec.name)}, if your router passes it on. Otherwise wake it on the machine.`
        : `Check its MAC address (${wake.mac}) in ${settingsOf(spec.name)}, and that wake-on-LAN is turned on in ${spec.name}'s firmware and network adapter.`,
    };
  }

  async ping(signal?: AbortSignal) {
    if (this.specs.length === 0)
      return { ok: true, detail: 'No local nodes configured (CONTROLLER_LOCAL_NODES is empty).' };
    const up = await Promise.all(this.specs.map(async (s) => (await this.probe(s, signal)) !== null));
    const n = up.filter(Boolean).length;
    return { ok: true, detail: `${n} of ${this.specs.length} local nodes answering.` };
  }
}
