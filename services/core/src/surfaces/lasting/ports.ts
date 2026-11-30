/**
 * ------------------------------------------------------------------
 *  Title    |  What a lasting surface acts on: automations and memory
 *  Ref      |  roadmap DI1, GU1 · DI3f
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Name the two systems the schedule and memory kinds act
 *           |  on, as small ports, so the kinds go through the real
 *           |  automations (the same create, delete and test run the
 *           |  routes use) and the real memory module (its proposals,
 *           |  its decisions and its git commit), never around them.
 *  How      |  AutomationsPort is built by automationRoutes() from its
 *           |  own dependencies and handed to the hub; the memory
 *           |  service already has the shape of MemoryPort and
 *           |  memoryRoutes() hands it over. Both ports reach the hub
 *           |  where Core builds those routes, so main.ts (at its line
 *           |  limit) needs no new wiring. A hub that has not been
 *           |  given a port answers "not ready", never a guess.
 * ------------------------------------------------------------------
 */

import type {
  AutomationTestRun,
  AutomationView,
  CreateAutomationRequest,
  MemoryProposal,
  ProposalDecisionRequest,
} from '@nvx/contracts';
import type { OwnerAction } from '../../http/owner';
import type { CaptureCandidate } from '../../memory/capture';
import type { CaptureMode, NotebookInfo } from '../../memory/service';

export interface AutomationsPort {
  /** The time zone schedules are read in. */
  zone: string;
  /** The same create the route runs (shape, schedule, targets, harm check), as the person's own act. */
  create(req: CreateAutomationRequest, owner: OwnerAction): Promise<AutomationView>;
  remove(id: string, owner: OwnerAction): Promise<void>;
  view(id: string): Promise<AutomationView | null>;
  /** What a run would do, without doing it (testRun.ts). */
  test(subject: {
    kind: string;
    title: string;
    cron: string | null;
    enabled: boolean;
    config: Record<string, unknown>;
  }): Promise<AutomationTestRun>;
  notebookTitle(id: string): Promise<string | null>;
}

export interface MemoryPort {
  captureMode(): Promise<CaptureMode>;
  consider(c: CaptureCandidate, o?: { notebook?: NotebookInfo | null }): Promise<MemoryProposal | null>;
  decide(id: string, req: ProposalDecisionRequest): Promise<MemoryProposal>;
}

/** Where the two ports meet the surfaces: filled in as Core builds the automation and memory routes. */
export class LastingHub {
  automations: AutomationsPort | null = null;
  memory: MemoryPort | null = null;
}

export const lastingHub = new LastingHub();
