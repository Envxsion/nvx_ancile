/**
 * ------------------------------------------------------------------
 *  Title    |  Subagents on an imported thread
 *  Ref      |  docs/claude-code.md (Nothing lost: subagents)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Collapse each subagent's conversation onto the message
 *           |  holding the Task (or Agent) call that started it:
 *           |  provenance.claude_code.subagent, an array of
 *           |  { call_id, description, messages }. A subagent whose
 *           |  call is not in the thread is left out (logged).
 *  How      |  Runs on every sync of a session. SubagentSeen remembers
 *           |  how many entries each subagent had when its digest was
 *           |  last written, so a sync where none has grown reads no
 *           |  message of the thread at all (24 Nov: each background
 *           |  pass over a long chat loaded the whole thread, tool
 *           |  results and all, to learn that nothing had changed).
 *  Note     |  Remembered for the latest 100 threads only, and forgotten
 *           |  when a thread is rebuilt from its session.
 * ------------------------------------------------------------------
 */

import type { Part } from '@nvx/contracts';
import { logFor } from '../obs/logger';
import { digestSubagent, type SubagentDigest } from './map';
import type { ClaudeCodeServiceDeps } from './service';

const log = logFor('claude-code');
const yieldNow = () => new Promise<void>((r) => setImmediate(r));

/** Per thread, how many entries each subagent had when its digest was last written. */
export class SubagentSeen {
  private readonly threads = new Map<string, Map<string, number>>();

  constructor(private readonly max = 100) {}

  forget(threadId: string) {
    this.threads.delete(threadId);
  }

  /** The agents whose entry count is not what was last written for them (all of them, for a thread not seen yet). */
  async grown(
    threadId: string,
    agents: string[],
    count: (agentId: string) => Promise<number | null>,
  ): Promise<string[]> {
    const known = this.threads.get(threadId);
    const out: string[] = [];
    for (const agentId of agents) {
      const had = known?.get(agentId);
      if (had === undefined || (await count(agentId)) !== had) out.push(agentId);
    }
    return out;
  }

  remember(threadId: string, counted: Map<string, number>) {
    const merged = new Map([...(this.threads.get(threadId) ?? []), ...counted]);
    this.threads.delete(threadId);
    this.threads.set(threadId, merged);
    if (this.threads.size > this.max) this.threads.delete(this.threads.keys().next().value as string);
  }
}

export async function attachSubagents(
  deps: Pick<ClaudeCodeServiceDeps, 'source' | 'threads'>,
  seenBefore: SubagentSeen,
  threadId: string,
  sessionId: string,
): Promise<void> {
  let agents: string[];
  try {
    agents = await deps.source.listSubagents(sessionId);
  } catch {
    return;
  }
  if (!agents.length) return;
  const grown = await seenBefore.grown(threadId, agents, (agentId) =>
    deps.source.subagentMessages(sessionId, agentId).then(
      (m) => m.length,
      () => null,
    ),
  );
  if (!grown.length) return;
  const counted = new Map<string, number>();
  const msgs = await deps.threads.messages(threadId);
  const byCall = new Map<string, { id: string; description: string | null }>();
  // Without its .meta.json a subagent's entries do not name the call that started it:
  // the call's result names the agent ("agentId: …"), and its prompt is the subagent's first.
  const results: { callId: string; text: string }[] = [];
  const byPrompt = new Map<string, string>();
  const seen = new Map<string, number>();
  for (const m of msgs) {
    for (const p of m.parts as Part[])
      if (p.type === 'tool_call') {
        const a = (p.args ?? {}) as Record<string, unknown>;
        const d =
          typeof a.description === 'string'
            ? a.description
            : typeof a.prompt === 'string'
              ? a.prompt.slice(0, 120)
              : null;
        byCall.set(p.call_id, { id: m.id, description: d });
        if (typeof a.prompt === 'string' && a.prompt.trim()) byPrompt.set(a.prompt.trim(), p.call_id);
      } else if (p.type === 'tool_result' && typeof p.result === 'string')
        results.push({ callId: p.call_id, text: p.result });
    const cc = (m.provenance?.claude_code ?? {}) as { subagent?: SubagentDigest[] };
    for (const d of cc.subagent ?? []) seen.set(d.agent_id, d.count);
  }
  const updates = new Map<string, SubagentDigest[]>();
  for (const agentId of grown) {
    const sub = await deps.source.subagentMessages(sessionId, agentId).catch(() => []);
    if (!sub.length || seen.get(agentId) === sub.length) {
      counted.set(agentId, sub.length);
      continue;
    }
    const digest = digestSubagent(agentId, sub);
    if (!digest.call_id || !byCall.has(digest.call_id)) {
      const named = new RegExp(`\\bagentId:\\s*${agentId.replace(/[^\w-]/g, '')}\\b`);
      const first = digest.messages.find((x) => x.role === 'user');
      const prompt = first?.parts
        .flatMap((x) => (x.type === 'text' ? [x.text] : []))
        .join('\n')
        .trim();
      digest.call_id =
        results.find((r) => named.test(r.text))?.callId ??
        (prompt ? byPrompt.get(prompt) : undefined) ??
        digest.call_id;
    }
    const host = digest.call_id ? byCall.get(digest.call_id) : undefined;
    if (!host) {
      log.debug(
        { session_id: sessionId, agent_id: agentId },
        'a subagent without its call in the thread was left out',
      );
      continue;
    }
    digest.description = host.description;
    const list = updates.get(host.id) ?? [
      ...((
        (msgs.find((m) => m.id === host.id)?.provenance?.claude_code ?? {}) as {
          subagent?: SubagentDigest[];
        }
      ).subagent ?? []),
    ];
    const at = list.findIndex((d) => d.agent_id === agentId);
    if (at >= 0) list[at] = digest;
    else list.push(digest);
    updates.set(host.id, list);
    counted.set(agentId, sub.length);
    await yieldNow();
  }
  for (const [id, list] of updates) {
    const cur = (msgs.find((m) => m.id === id)?.provenance?.claude_code ?? {}) as Record<string, unknown>;
    await deps.threads.updateMessage(id, { provenance: { claude_code: { ...cur, subagent: list } } });
  }
  // Remembered only once written.
  seenBefore.remember(threadId, counted);
}
