/**
 * ------------------------------------------------------------------
 *  Title    |  What an outgoing call says, and where it goes
 *  Ref      |  SC4 · docs/permissions.md
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Two small readers the gate uses on a call that sends
 *           |  something out: the text of the message (without its
 *           |  addresses), and a few words for where it goes.
 *  How      |  Moved out of gate.ts unchanged, so the gate stays
 *           |  under its line limit (QF15e).
 * ------------------------------------------------------------------
 */

/** Keys that say where a message goes, not what it says (SC4 reads only the message). */
const ADDRESS_KEYS =
  /^(to|cc|bcc|recipients?|emails?|addresses|users|channels?|channel_id|numbers|phones?|invitees|attendees|url|uri|endpoint|method|headers|repo|owner|branch|base|head|id|thread_id|ts)$/i;

/** The text of an outgoing message: the string values of its arguments, without where it goes. */
export function messageText(args: unknown): string {
  if (typeof args === 'string') return args;
  const out: string[] = [];
  const walk = (v: unknown, depth: number) => {
    if (depth > 8 || out.length > 200) return;
    if (typeof v === 'string') out.push(v);
    else if (typeof v === 'number') out.push(String(v));
    else if (Array.isArray(v)) for (const x of v) walk(x, depth + 1);
    else if (v && typeof v === 'object')
      for (const [k, x] of Object.entries(v as Record<string, unknown>))
        if (!ADDRESS_KEYS.test(k)) walk(x, depth + 1);
  };
  walk(args, 0);
  return out.join('\n').slice(0, 50_000);
}

/** Where an outgoing message goes, in a few words for the cards (SC4). */
export function destinationOf(req: { action: string; resource: string }): string {
  const a = req.action;
  if (/^(email|mail|gmail|outlook)\./.test(a)) return 'an email';
  if (/^(slack|chat|teams|discord|sms)\./.test(a)) return 'a chat message';
  if (/^github\./.test(a)) return 'GitHub';
  if (a === 'claude_code.SendMessage') return 'another Claude Code session';
  if (/^http\./.test(a)) {
    try {
      return `a web address (${new URL(req.resource.replace(/^http:/, '')).hostname})`;
    } catch {
      return 'a web address';
    }
  }
  if (/^(mcp|plugin)\./.test(a)) return `the tool server ${a.split('.')[1] ?? ''}`.trim();
  return 'somewhere outside';
}
