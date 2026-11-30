/**
 * ------------------------------------------------------------------
 *  Title    |  Settings panels: Models
 *  Ref      |  ST1 §2, §3 (spec ST1)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The screens that held model settings before ST1, as
 *           |  sections of Models: accounts and keys, the Claude Code
 *           |  card, the models list, helper models, fallback chains,
 *           |  plan limits and spend, and compute nodes.
 *  How      |  Each wraps the component it always was. The Claude
 *           |  Code card leaves its telemetry switch to Privacy and
 *           |  permissions, where it is a setting about sharing.
 * ------------------------------------------------------------------
 */

import { ClaudeCodeGroup } from '../../../claudecode/ClaudeCodeGroup';
import { ComputeScreen } from '../../../compute/ComputeScreen';
import { ApiKeysGroup } from '../../../credentials/ApiKeys';
import { DecisionsGroup } from '../../../decisions/DecisionsGroup';
import { EnginesGroup } from '../../../engines/EngineCards';
import { PaymentSourcesGroup } from '../../../fabric/PaymentSources';
import { PlansGroup } from '../../../fabric/PlanCards';
import { UsageGroup } from '../../../usage/UsageView';
import { LiveModels } from '../../admin/live';
import { RoutingEditor } from '../../admin/RoutingEditor';
import { DemoOr } from './DemoOr';
import { DemoCompute } from './demo';

export const Accounts = ApiKeysGroup;
export const ClaudeCode = ClaudeCodeGroup;
export const Engines = EnginesGroup;
export const Models = LiveModels;
export const HelperModels = DecisionsGroup;
export const Routing = RoutingEditor;
export const PlanLimits = UsageGroup;
export const PaymentSources = PaymentSourcesGroup;
export const Plans = PlansGroup;
export const Compute = () => <DemoOr sample={DemoCompute} real={ComputeScreen} />;
