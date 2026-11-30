/**
 * ------------------------------------------------------------------
 *  Title    |  ComputeProvider
 *  Ref      |  DESIGN.md §2 (remote compute), §12 (extensibility)
 *  ID       |  controller
 * ------------------------------------------------------------------
 *  Purpose  |  The seam that keeps Ancile free of any one GPU vendor.
 *           |  RunPod is the first adapter; Lambda, Vast, Modal or a
 *           |  box under the desk implement the same four methods.
 *  Note     |  Adapters never throw raw HTTP errors: they throw
 *           |  ProviderError carrying an OperationError whose
 *           |  suggestion a person can act on.
 * ------------------------------------------------------------------
 */

import type { CreateNodeSpec, NodeAction, NodeState, Operation } from '@nvx/contracts/controller';

export type OperationError = NonNullable<Operation['error']>;

export interface ProviderNode {
  ref: string;
  name: string;
  state: NodeState;
  gpuType: string | null;
  hourlyRate: number | null;
  /** Data centre or LAN location, when the provider reports one. */
  region?: string | null;
  /** OpenAI-compatible base URL when the node serves models (e.g. RunPod proxy URL). */
  endpointUrl: string | null;
  /** Models the node reports serving, when the provider can tell. */
  servedModels?: string[];
  raw: unknown;
}

export interface ActionAck {
  /** The provider accepted the request (it may still be in progress). */
  accepted: true;
  /** State reported in the response, when the provider returns one. */
  state: NodeState | null;
  detail: string;
}

export interface ComputeProvider {
  readonly id: string;
  getNode(ref: string, signal?: AbortSignal): Promise<ProviderNode>;
  action(ref: string, action: NodeAction, idempotencyKey: string, signal?: AbortSignal): Promise<ActionAck>;
  /**
   * Create a node (e.g. a RunPod pod) and return it as first seen. Optional:
   * providers that only manage existing machines leave it out.
   */
  create?(
    spec: CreateNodeSpec & { name: string },
    idempotencyKey: string,
    signal?: AbortSignal,
  ): Promise<ProviderNode>;
  /**
   * Cheap reachability probe for /ready and the self-diagnostic. `refused`
   * is true only when the provider answered and turned the key down; a
   * provider that could not be reached is not a refusal.
   */
  ping(signal?: AbortSignal): Promise<{ ok: boolean; detail: string; refused?: boolean }>;
  /**
   * Answer a data-plane request itself (the fake provider's sample nodes,
   * whose endpoint URL starts with fake://). Real providers leave it out.
   */
  serve?(ref: string, path: string, body: Record<string, unknown>): Response | Promise<Response>;
  /**
   * How long to wait for an action to show (CM2: a machine waking takes
   * minutes, not a pod's fifteen). Null or absent: the executor's budget.
   */
  waitBudgetMs?(ref: string, action: NodeAction): Promise<number | null>;
  /**
   * Why an action did not show in time, in words a person can act on (CM2:
   * the machine never woke, or woke but its model server did not start).
   */
  explain?(ref: string, action: NodeAction, signal?: AbortSignal): Promise<OperationError | null>;
}

export class ProviderError extends Error {
  constructor(
    readonly error: OperationError,
    readonly status: number | null,
    readonly retryable: boolean,
  ) {
    super(error.provider_message);
    this.name = 'ProviderError';
  }
}
