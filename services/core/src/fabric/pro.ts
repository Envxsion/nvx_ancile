/**
 * ------------------------------------------------------------------
 *  Title    |  Fabric: the Pro seam
 *  Ref      |  roadmap FB1, PS1 (Pro half) · services/core/src/pro
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  The four places a Pro build plugs into the fabric. The
 *           |  Free fabric works without any of them.
 *  How      |  Optional hooks on FabricDeps.pro. Each is called where
 *           |  its Free behaviour lives, and absent means Free.
 *  Note     |  No feature ids are added here.
 * ------------------------------------------------------------------
 */

import type { FabricHealth, ModelConfig, PaymentOrder, SourceMeter } from '@nvx/contracts';
import type { OrderContext } from './order';

export interface FabricProHooks {
  /**
   * TODO(phase-6): Pro seam.
   */
  rules?: (chain: ModelConfig[], ctx: OrderContext) => ModelConfig[] | null;
  /** TODO(phase-6): Pro seam. */
  recordHealth?: (health: FabricHealth) => void;
  /**
   * TODO(phase-6): Pro seam.
   */
  policyFor?: (where: { notebookId?: string; flowId?: string }) => PaymentOrder[] | null;
  /** TODO(phase-6): Pro seam. */
  forecast?: (meters: readonly SourceMeter[]) => { source: string; reaches_at: string | null }[];
}
