/**
 * ------------------------------------------------------------------
 *  Title    |  Who pays for a model
 *  Ref      |  docs/claude-code.md (Plan or key) · roadmap MD3
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  The same Claude model can answer on your Claude plan
 *           |  (through Claude Code) or on an API key. This says which
 *           |  bills what, so every list can label it.
 *  How      |  One pure function from a model and what Claude Code
 *           |  reports about its sign-in. Where a model runs (your
 *           |  computer, your network, a rented node) is decided by
 *           |  isLocalModel in engines/select.ts, not a second rule.
 *           |  A server you added is a key-billed cloud service until
 *           |  its owner says it stays on this network (sends_prompts).
 *  Note     |  Claude Code signed in with an API key or a cloud account
 *           |  is pay per use, not a plan. An unknown sign-in is taken
 *           |  as a plan with no name.
 * ------------------------------------------------------------------
 */

import { isCreditModel, type ModelBilling, type ModelConfig, PLAN_CREDIT_PAYER } from '@nvx/contracts';
import { isLocalModel } from '../engines/select';

/** What Claude Code says about its sign-in (claude auth status). */
export interface ClaudeAuth {
  signed_in: boolean;
  auth_method: string | null;
  plan: string | null;
}

/** Sign-ins that bill per token, and who bills (mirrors the cockpit's planCost). */
const METERED: Record<string, string> = {
  api_key: 'anthropic',
  apikey: 'anthropic',
  bedrock: 'bedrock',
  vertex: 'vertex',
  foundry: 'foundry',
};

type Billable = Pick<ModelConfig, 'provider' | 'via' | 'base_url' | 'runs_on'> & { id?: string };

/**
 * CR1: is this model paid from the plan's monthly API credit? The Claude Code
 * variants run on the Anthropic key (`claude-code/<model>@credit`), and so do
 * Anthropic's own models once the key is marked as drawing on the credit.
 * A custom endpoint named "anthropic" is not Anthropic.
 */
export function paidFromCredit(m: Billable, creditOn: boolean): boolean {
  if (!creditOn) return false;
  if (m.provider === 'claude_code') return isCreditModel(m.id);
  return m.provider === 'anthropic' && m.via === 'direct' && !m.base_url;
}

export function billingOf(m: Billable, claude: ClaudeAuth | null, creditOn = false): ModelBilling {
  if (paidFromCredit(m, creditOn)) return { kind: 'credit', payer: PLAN_CREDIT_PAYER };
  if (m.provider === 'claude_code') {
    const metered = claude?.auth_method ? METERED[claude.auth_method.toLowerCase()] : undefined;
    if (metered) return { kind: 'key', payer: metered };
    return { kind: 'plan', payer: claude?.plan?.toLowerCase() || null };
  }
  if (m.provider === 'fake') return { kind: 'none', payer: null };
  if (m.runs_on === 'rented') return { kind: 'rented', payer: null };
  // Ollama on a server of your own, near or far, bills nothing: whose machine it is is a privacy matter, not a price.
  if (isLocalModel(m) || m.provider === 'ollama') return { kind: 'local', payer: null };
  return { kind: 'key', payer: m.provider };
}
