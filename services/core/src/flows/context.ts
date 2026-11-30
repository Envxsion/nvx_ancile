/**
 * ------------------------------------------------------------------
 *  Title    |  Flow context
 *  Ref      |  DESIGN.md §16.2
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Decide exactly what one node is shown: which part of
 *           |  the conversation, which passages, which memory, and
 *           |  which earlier nodes' work, trimmed to a token budget.
 *  How      |  A policy comes from the edge that brought the work, else
 *           |  from a Context node just before it, else the default
 *           |  (whole branch, retrieved passages, memory pack, previous
 *           |  node's work). Trimming order: upstream work, sources,
 *           |  conversation (oldest first), memory.
 *  Note     |  The assembled payload is recorded for the editor's "last
 *           |  run" view and for estimate-context.
 * ------------------------------------------------------------------
 */

import { type ContextPolicy, FULL_CONTEXT } from '@nvx/contracts';
import { withTurnContext } from '../conductor/context';
import type { CacheScope, ModelMessage } from '../gateway/types';
import { approxTokens } from '../memory/inject';
import { withoutCarried } from './stepMemory';

export interface Upstream {
  node: string;
  label: string;
  text: string;
}

export interface Payload {
  system: string;
  messages: ModelMessage[];
  tokens: {
    system: number;
    memory: number;
    sources: number;
    conversation: number;
    upstream: number;
    task: number;
  };
  /** What was cut to fit the budget, in words. */
  trimmed: string[];
  /** QF15d: the thread's cache scope, when the step started as the plain chat starts. */
  cache?: CacheScope;
}

export interface ContextSources {
  /** The conversation for a mode, oldest first, ending before the message being answered. */
  conversation(policy: ContextPolicy['conversation']): Promise<ModelMessage[]>;
  sources(policy: ContextPolicy['sources']): Promise<string>;
  memory(mode: ContextPolicy['memory']): Promise<string>;
  /**
   * QF15d: the thread as the plain chat sends it: its frozen system prompt, its earlier messages as they
   * were sent (ending with the question being answered) and its cache scope. A step that reads the whole
   * branch starts with exactly this, so the provider's cached start is the chat's and holds across steps.
   * Absent or null: the step builds its own (a try run, a thread with nothing sent yet).
   */
  thread?(): Promise<{ system: string; history: ModelMessage[]; cache?: CacheScope } | null>;
}

export const DEFAULT_POLICY: ContextPolicy = FULL_CONTEXT;

const TEAM_NOTE =
  'You are one step in a team of models answering the user. Do your part well and plainly; another step may build on your output.';

function upstreamBlock(items: Upstream[]): string {
  if (!items.length) return '';
  return ['Work so far from the team:', ...items.map((u) => `### ${u.label}\n${u.text.trim()}`)].join('\n\n');
}

function cut(text: string, maxTokens: number): string {
  if (approxTokens(text) <= maxTokens) return text;
  const chars = Math.max(0, maxTokens * 4 - 20);
  return `${text.slice(0, chars).trimEnd()}… (shortened to fit)`;
}

/**
 * Build what a model node sees.
 * `task` is a manager's or loop's instruction for this call: it replaces the
 * user's message as the thing to do (with upstream 'plan', it is all it sees).
 */
export async function assemble(opts: {
  policy: ContextPolicy;
  role: string;
  input: string;
  upstream: Upstream[];
  task?: string;
  src: ContextSources;
}): Promise<Payload> {
  const p = opts.policy;
  // QF15d: a step that reads the whole branch starts as the plain chat does.
  const thread =
    p.conversation.mode === 'branch' && opts.src.thread ? await opts.src.thread().catch(() => null) : null;
  const [memory, sources, conversation] = await Promise.all([
    p.memory === 'none' ? Promise.resolve('') : opts.src.memory(p.memory),
    p.sources.mode === 'none' ? Promise.resolve('') : opts.src.sources(p.sources),
    thread
      ? Promise.resolve(thread.history.slice(0, -1))
      : p.conversation.mode === 'none'
        ? Promise.resolve([] as ModelMessage[])
        : opts.src.conversation(p.conversation),
  ]);

  let up: Upstream[] = [];
  if (p.upstream === 'previous' || p.upstream === 'all') up = opts.upstream;
  else if (p.upstream === 'plan' && !opts.task) up = opts.upstream.slice(-1);

  let task: string;
  if (p.upstream === 'plan') task = opts.task ?? up[0]?.text ?? opts.input;
  else task = opts.task ? `${opts.task}\n\nThe user's message was:\n${opts.input}` : opts.input;
  if (p.upstream === 'plan') up = [];

  let upstreamText = upstreamBlock(up);
  let sourcesText = sources;
  // QF15f: what the chat's frozen system prompt already carries is not sent a second time.
  let memoryText = thread ? withoutCarried(memory, thread.system) : memory;
  let convo = conversation;
  const trimmed: string[] = [];

  const total = () =>
    approxTokens(opts.role) +
    approxTokens(memoryText) +
    approxTokens(sourcesText) +
    convo.reduce((n, m) => n + approxTokens(m.content), 0) +
    approxTokens(upstreamText) +
    approxTokens(task);

  const budget = p.budget_tokens;
  if (budget && total() > budget) {
    const over = () => total() - budget;
    if (over() > 0 && upstreamText) {
      upstreamText = cut(upstreamText, Math.max(200, approxTokens(upstreamText) - over()));
      trimmed.push('earlier steps shortened');
    }
    if (over() > 0 && sourcesText) {
      sourcesText = cut(sourcesText, Math.max(0, approxTokens(sourcesText) - over()));
      trimmed.push('passages shortened');
    }
    while (over() > 0 && convo.length) {
      convo = convo.slice(1);
      if (!trimmed.includes('older turns dropped')) trimmed.push('older turns dropped');
    }
    if (over() > 0 && memoryText) {
      memoryText = cut(memoryText, Math.max(0, approxTokens(memoryText) - over()));
      trimmed.push('memory shortened');
    }
  }

  // The passages change every turn, so they ride on this turn's message, not the
  // system prompt: the role, memory and earlier turns stay a stable prefix that
  // providers' prompt caches can hold (conductor/context.ts, withTurnContext).
  const roleText = opts.role.trim() || TEAM_NOTE;
  // On the plain chat's start the system prompt is the chat's, frozen: the step's role, memory and
  // passages ride on the question, after the part the provider has cached.
  const system = thread ? thread.system : [roleText, memoryText].filter(Boolean).join('\n\n');
  const userTurn = thread
    ? [task, upstreamText].filter(Boolean).join('\n\n---\n\n')
    : [sourcesText, task, upstreamText].filter(Boolean).join('\n\n---\n\n');
  const question: ModelMessage = { role: 'user', content: userTurn };
  const lead = thread
    ? [`Your part in this answer:\n${roleText}`, memoryText, sourcesText].filter(Boolean).join('\n\n')
    : '';
  return {
    system,
    messages: thread ? withTurnContext([...convo, question], lead) : [...convo, question],
    ...(thread?.cache && { cache: thread.cache }),
    tokens: {
      system: approxTokens(opts.role),
      memory: approxTokens(memoryText),
      sources: approxTokens(sourcesText),
      conversation: convo.reduce((n, m) => n + approxTokens(m.content), 0),
      upstream: approxTokens(upstreamText),
      task: approxTokens(task),
    },
    trimmed,
  };
}

/** A policy with every field present (an edge may give a partial one through defaults). */
export function policyOr(
  p: ContextPolicy | undefined,
  fallback: ContextPolicy = DEFAULT_POLICY,
): ContextPolicy {
  return p ?? fallback;
}

/** QF15d: `context: 'none'` on a step drops the conversation, passages and memory; the rest of its policy stands. */
export function threadPolicy(p: ContextPolicy, context: 'thread' | 'none' | undefined): ContextPolicy {
  return context === 'none'
    ? { ...p, conversation: { mode: 'none' }, sources: { mode: 'none' }, memory: 'none' }
    : p;
}
