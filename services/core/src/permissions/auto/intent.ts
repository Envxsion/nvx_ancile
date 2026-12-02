/**
 * ------------------------------------------------------------------
 *  Title    |  A checked quote of the person's own words
 *  Ref      |  plan row AZ1 · docs/auto-mode.md (Nothing waits for a
 *           |  click) · R1
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  A send, a push, a merge or a publish cannot be undone
 *           |  and reaches outside the task. When no second model is
 *           |  there to check it, Auto lets it run only if the
 *           |  person's own words name it: a sentence they wrote that
 *           |  says the act and says where it goes.
 *  How      |  `findQuote` reads only what the person wrote (the run's
 *           |  goal and decisions with trust `person`, never a tool's
 *           |  or a page's words) and returns the sentence, or null.
 *           |  The act must be named (send, push, merge, publish; a
 *           |  force push must say force) and so must where it goes (a
 *           |  recipient, a channel, a branch, a pull request number)
 *           |  whenever the call has one. A call with no target a
 *           |  sentence could name (a message to nobody in particular)
 *           |  has no quote.
 *  Note     |  A preview, not a decision: the models decide, this only
 *           |  tells Auto when their absence may be covered by what the
 *           |  person said. The receipt shows the quote.
 * ------------------------------------------------------------------
 */

import type { QuoteKind } from './zeroTouch';

const VERBS: Record<QuoteKind, RegExp> = {
  send: /\b(send|email|e-?mail|mail|message|post|reply|forward|share|notify|invite|dm|text|tell)\b/,
  push: /\bpush\b/,
  merge: /\bmerge\b/,
  publish: /\b(publish|release|deploy|ship)\b/,
  force_push: /\bforce[- ]?push\b|\bpush\b[^.!?\n]*\bforce\b|\bforce\b[^.!?\n]*\bpush\b|--force\b/,
};

export interface QuoteCall {
  kind: QuoteKind;
  action: string;
  resource: string;
  args?: unknown;
}

/** Words in the call a sentence could name: recipients, channels, branches, numbers, repositories. */
function targets(c: QuoteCall): string[] {
  const out = new Set<string>();
  const add = (v: unknown) => {
    if (typeof v === 'number') out.add(String(v));
    if (typeof v !== 'string') return;
    const s = v.trim().toLowerCase();
    if (s.length >= 2 && s.length <= 80) out.add(s);
  };
  const keys =
    /^(to|cc|bcc|recipient|recipients|channel|email|address|repo|repository|branch|number|pr|name|package|remote|ref)$/i;
  const walk = (v: unknown, depth: number) => {
    if (depth > 3 || v === null || typeof v !== 'object') return;
    for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
      if (keys.test(k)) Array.isArray(x) ? x.forEach(add) : add(x);
      else walk(x, depth + 1);
    }
  };
  walk(c.args, 0);
  // `git push origin feature`, `npm publish --tag next`: the words after the verb in a shell command.
  if (c.resource.startsWith('shell:')) {
    const m = /\bgit\s+push\b([^\n;&|]*)/i.exec(c.resource);
    for (const w of (m?.[1] ?? '').split(/\s+/)) if (w && !w.startsWith('-')) add(w);
  }
  // A recipient written in the resource (`email:to/pat@example.com`).
  for (const e of c.resource.match(/[\w.+-]+@[\w.-]+/g) ?? []) add(e);
  const pr = /(?:pr|pull|merge)[^0-9]{0,12}(\d+)/i.exec(c.resource);
  if (pr?.[1]) add(pr[1]);
  return [...out];
}

/** The person's own sentence that names this act and where it goes, or null. */
export function findQuote(own: readonly string[], c: QuoteCall): string | null {
  const need = targets(c);
  // A send with nothing a sentence could name cannot be quoted; a push or merge may have only its verb.
  if (c.kind === 'send' && need.length === 0) return null;
  for (const text of own) {
    for (const raw of text.normalize('NFKC').split(/(?<=[.!?])\s+|\n+/)) {
      const s = raw.trim();
      if (!s || s.length > 400) continue;
      const low = s.toLowerCase();
      if (!VERBS[c.kind].test(low)) continue;
      if (need.length > 0 && !need.some((t) => low.includes(t))) continue;
      return s.length > 200 ? `${s.slice(0, 197)}...` : s;
    }
  }
  return null;
}
