/**
 * ------------------------------------------------------------------
 *  Title    |  A fake Controller and a fake GPU provider, in memory
 *  Ref      |  CT1 · docs/testing.md
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Prove the agent compute rules without a real node, a
 *           |  real provider or any money. Answers the Controller's
 *           |  control-plane routes the agent tools use.
 *  How      |  `FakeController` is a ControllerClient. Nodes, rules
 *           |  and costs are plain fields a test sets; every call is
 *           |  kept in `calls`. `noNetwork()` makes any real fetch or
 *           |  socket in the test fail loudly.
 * ------------------------------------------------------------------
 */

import net from 'node:net';
import { AncileError } from '@nvx/contracts';
import type { ComputeNode, Rule } from '@nvx/contracts/controller';
import type { ControllerClient } from '../../src/compute/controller';
import { listedRate } from '../../src/compute/gpu';

export interface Call {
  method: string;
  path: string;
  body?: unknown;
}

export const node = (over: Partial<ComputeNode> & { id: string }): ComputeNode => ({
  provider: 'runpod',
  provider_ref: over.id,
  name: over.id,
  gpu_type: 'NVIDIA RTX A6000',
  region: null,
  observed_state: 'running',
  desired_state: 'running',
  endpoint_url: null,
  served_models: [],
  hourly_rate: 0.79,
  storage_rate_month: 0,
  healthy: true,
  last_activity_at: null,
  ...over,
});

export class FakeController implements ControllerClient {
  configured = true;
  nodes: ComputeNode[] = [];
  rules: Rule[] = [];
  provider = { kind: 'runpod', connected: true, detail: 'fake' };
  total = 0;
  month = '2026-10';
  calls: Call[] = [];
  /** The Controller does not answer. */
  down = false;
  /** The provider has none of these GPUs. */
  outOf = new Set<string>();
  /** Adding the idle rule fails. */
  ruleFails = false;
  private seq = 0;

  gets(): number {
    return this.calls.filter((c) => c.method === 'GET').length;
  }
  sent(path: RegExp | string): Call[] {
    return this.calls.filter(
      (c) => c.method !== 'GET' && (typeof path === 'string' ? c.path === path : path.test(c.path)),
    );
  }

  async get<T>(path: string): Promise<T> {
    this.calls.push({ method: 'GET', path });
    if (this.down)
      throw new AncileError({
        code: 'compute.unavailable',
        title: 'The Controller is not answering',
        hint: 'It starts with NVX Ancile.',
        status: 503,
        retryable: true,
        errorClass: 'transient',
      });
    if (path === '/nodes') return { items: structuredClone(this.nodes) } as T;
    if (path === '/provider') return structuredClone(this.provider) as T;
    if (path === '/rules') return { items: structuredClone(this.rules) } as T;
    if (path.startsWith('/costs'))
      return {
        month: this.month,
        nodes: [],
        total_to_date: this.total,
        projected_total: this.total,
        cap: null,
      } as T;
    throw new Error(`fake controller: no GET ${path}`);
  }

  async send<T>(method: 'POST' | 'PUT' | 'DELETE', path: string, body?: unknown): Promise<T> {
    this.calls.push({ method, path, body });
    if (this.down)
      throw new AncileError({
        code: 'compute.unavailable',
        title: 'The Controller is not answering',
        hint: 'It starts with NVX Ancile.',
        status: 503,
        errorClass: 'transient',
      });
    if (path === '/nodes/create') {
      const b = body as { name: string; spec: { gpu_type_id: string; gpu_count: number } };
      if (this.outOf.has(b.spec.gpu_type_id))
        throw new AncileError({
          code: 'provider.capacity_unavailable',
          title: 'No capacity',
          hint: 'Try another GPU',
          status: 422,
          errorClass: 'permanent',
        });
      const id = `n${++this.seq}`;
      this.nodes.push(
        node({
          id,
          name: b.name,
          gpu_type: b.spec.gpu_count > 1 ? `${b.spec.gpu_count}× ${b.spec.gpu_type_id}` : b.spec.gpu_type_id,
          observed_state: 'starting',
          hourly_rate: listedRate(b.spec.gpu_type_id, b.spec.gpu_count).usd_hr,
        }),
      );
      return { operation_id: `op${this.seq}`, node_id: id } as T;
    }
    if (path === '/rules') {
      if (this.ruleFails)
        throw new AncileError({
          code: 'compute.failed',
          title: 'No',
          hint: 'No',
          status: 500,
          errorClass: 'transient',
        });
      const r = { id: `r${++this.seq}`, ...(body as object) } as Rule;
      this.rules.push(r);
      return r as T;
    }
    const act = /^\/nodes\/([^/]+)\/actions$/.exec(path);
    if (act) {
      const n = this.nodes.find((x) => x.id === decodeURIComponent(act[1] ?? ''));
      const a = (body as { action: string }).action;
      if (n) {
        if (a === 'start' || a === 'restart') n.observed_state = 'starting';
        else if (a === 'stop') n.observed_state = 'stopped';
        else if (a === 'terminate') n.observed_state = 'terminated';
      }
      return { operation_id: `op${++this.seq}` } as T;
    }
    throw new Error(`fake controller: no ${method} ${path}`);
  }

  async raw(): Promise<Response> {
    throw new Error('fake controller: no streams');
  }
}

/** Any real fetch or socket in a test fails: nothing here reaches a network. Call the result to undo. */
export function noNetwork(): () => void {
  const realFetch = globalThis.fetch;
  const realConnect = net.Socket.prototype.connect;
  globalThis.fetch = (() => {
    throw new Error('a test tried to use the network (fetch)');
  }) as typeof fetch;
  net.Socket.prototype.connect = (() => {
    throw new Error('a test tried to use the network (socket)');
  }) as never;
  return () => {
    globalThis.fetch = realFetch;
    net.Socket.prototype.connect = realConnect;
  };
}
