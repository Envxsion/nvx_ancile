/**
 * ------------------------------------------------------------------
 *  Title    |  "Now": Keystone with nothing typed
 *  Ref      |  K2a · K2a §5 · research/quick-search.md part 7 · UR2
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  What is happening, at a glance: approvals waiting,
 *           |  agents working, today's spend against its limits, the
 *           |  last three threads, and a terminal command that failed.
 *  How      |  Pure: what is known now in, rows out, each with where it
 *           |  goes. A row that wants attention says how, as a claim
 *           |  for the arbiter (runtime/attention.ts): always a badge,
 *           |  never a bold kind, so Now can never take the view's one
 *           |  bold move. The bar draws a row's mark only while its
 *           |  claim is granted.
 *  Note     |  Spend shows dollars only where they are dollars; a plan
 *           |  shows its share of the allowance. A limit that is not
 *           |  set is not invented. `TODO(phase-6)`: the `spend`
 *           |  signal's feeder (limits) lands with FB1.
 * ------------------------------------------------------------------
 */

import type { Claim } from '../runtime/attention';
import type { CommandRecord } from '../terminal/history';
import type { KItem } from './types';

export interface NowInputs {
  /** Approvals waiting for you. */
  approvals: number;
  /** The first one, so Enter opens it. */
  firstApproval?: string | null;
  /** Agents and runs working now. */
  agents: number;
  /** Today's recorded spend in dollars (null: not known). */
  todayUsd: number | null;
  /** Today's limit in dollars, when one is set (the spend signal). */
  limitUsd?: number | null;
  /** A plan's allowance used, in percent, with its name ("Claude plan, this session"). */
  plan?: { label: string; percent: number } | null;
  threads: readonly { id: string; title: string; updatedAt?: string | null; notebookId?: string | null }[];
  failure: CommandRecord | null;
}

export type NowClaim = Pick<Claim, 'id' | 'class' | 'kind' | 'text'>;

export interface NowRow extends KItem {
  claim?: NowClaim;
}

const money = (usd: number) => (usd < 0.01 && usd > 0 ? 'under $0.01' : `$${usd.toFixed(2)}`);
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** The rows of Now, in the order they are drawn. */
export function nowRows(i: NowInputs): NowRow[] {
  const rows: NowRow[] = [];
  if (i.approvals > 0)
    rows.push({
      key: 'now approvals',
      section: 'now',
      title: `${plural(i.approvals, 'approval', 'approvals')} waiting`,
      meta: 'Waiting for you',
      icon: 'gate',
      fixed: true,
      claim: { id: 'keystone.now.approvals', class: 'waiting', kind: 'badge', text: 'approvals waiting' },
    });
  if (i.agents > 0)
    rows.push({
      key: 'now agents',
      section: 'now',
      title: `${plural(i.agents, 'agent', 'agents')} working`,
      meta: 'Show activity',
      icon: 'pulse',
      fixed: true,
      claim: { id: 'keystone.now.agents', class: 'live', kind: 'badge', text: 'agents working' },
    });
  if (i.failure) {
    const what = i.failure.command ? i.failure.command : 'A command';
    rows.push({
      key: 'now terminal-failure',
      section: 'now',
      title: `${what.length > 60 ? `${what.slice(0, 60)}…` : what} failed`,
      meta: `Exit ${i.failure.code} · in the terminal`,
      icon: 'terminal',
      fixed: true,
      claim: { id: 'keystone.now.terminal', class: 'other', kind: 'badge', text: 'a command failed' },
    });
  }
  if (i.todayUsd !== null || i.plan) {
    const parts: string[] = [];
    if (i.todayUsd !== null)
      parts.push(
        i.limitUsd ? `${money(i.todayUsd)} of ${money(i.limitUsd)} today` : `${money(i.todayUsd)} today`,
      );
    if (i.plan) parts.push(`${i.plan.label} ${Math.round(i.plan.percent)}% used`);
    rows.push({
      key: 'now spend',
      section: 'now',
      title: parts.join(' · '),
      meta: i.limitUsd ? 'Spend against your limit' : 'Spend and limits',
      icon: 'value',
      fixed: true,
      claim: { id: 'keystone.now.spend', class: 'value', kind: 'badge', text: 'spend today' },
    });
  }
  const recent = [...i.threads]
    .sort((a, b) => Date.parse(b.updatedAt ?? '') - Date.parse(a.updatedAt ?? '') || 0)
    .slice(0, 3);
  for (const t of recent)
    rows.push({
      key: `thread ${t.id} now`,
      section: 'now',
      title: t.title,
      meta: 'Thread',
      icon: 'thread',
      notebookId: t.notebookId ?? null,
      learn: `thread:${t.id}`,
      go: { to: '/t/$threadId', params: { threadId: t.id } },
      fixed: true,
    });
  return rows;
}
