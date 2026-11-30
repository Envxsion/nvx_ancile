/**
 * ------------------------------------------------------------------
 *  Title    |  The fixed check on a message to another thread
 *  Ref      |  AM1 · design note: agent mail rule 2 · permissions/fixed.ts
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  A message to another thread goes through the gate like
 *           |  any call, on its real arguments. The tool's own tier is
 *           |  routine (it only writes a row in Ancile's database), so
 *           |  this check is what makes it ask where it matters.
 *  How      |  It resolves the thread the message names, as the tool
 *           |  will, and asks every time (critical, never remembered,
 *           |  no grant satisfies it) when:
 *           |    - either end keeps its data on this computer and the
 *           |      other end is not the same notebook (a private
 *           |      notebook never sends or receives without the
 *           |      person's yes; the approval shows the text), or the
 *           |      privacy of the two ends differs;
 *           |    - the thread is in another notebook;
 *           |    - the sender's autonomy is Manual.
 *           |  Inside one notebook, in Balanced and Auto, it does not
 *           |  ask. Where privacy could not be told, it counts as
 *           |  private. A thread that does not exist is the tool's to
 *           |  report: nothing is sent, so there is nothing to ask.
 *  Note     |  Mail from outside apps never gets here: base.cedar's
 *           |  external-read-only rule forbids it first. A check that
 *           |  cannot run is a block (the gate's own fixed.unavailable).
 *           |  TODO(phase-5): "Ask unless the person allowed that
 *           |  pair" (design note rule 2) is not built: a message to
 *           |  another notebook asks every time. A remembered pair needs
 *           |  the resource to name both notebooks, which the tool
 *           |  cannot do before the gate (it resolves a title after).
 * ------------------------------------------------------------------
 */

import type { AutonomyInput, AutonomyResolution } from '@nvx/contracts';
import { MAIL_ACTION } from '@nvx/contracts';
import type { FloorHit } from '../permissions/auto/floors';
import type { FixedCall, FixedCheck } from '../permissions/fixed';
import { say } from './errors';
import type { MailService, Route } from './service';

export const MAIL_RULES = {
  private: 'mail.private',
  other_notebook: 'mail.other_notebook',
  manual: 'mail.manual',
} as const;

const ask = (rule: string, reason: string): FloorHit => ({ verdict: 'ask', rule, reason });

/** What the guard says for a route and a tier, or null when the message may go without asking. */
export function judge(route: Route, tier: 'manual' | 'balanced' | 'auto'): FloorHit | null {
  const where = `${say(route.to.title)}`;
  const private_ = route.senderPrivate || route.recipientPrivate;
  const differs = route.senderPrivate !== route.recipientPrivate;
  if (private_ && (route.doubt || differs || !route.sameNotebook))
    return ask(
      MAIL_RULES.private,
      `This message goes ${route.senderPrivate ? 'out of' : 'into'} a private notebook, to ${where}. A private notebook sends and receives only with your yes each time. Read the text first.`,
    );
  if (!route.sameNotebook)
    return ask(
      MAIL_RULES.other_notebook,
      `This message goes to ${where}, a thread in another notebook. It asks each time. Read the text first.`,
    );
  if (tier === 'manual')
    return ask(MAIL_RULES.manual, `You are in Manual, so a message to another thread (${where}) asks first.`);
  return null;
}

export class MailGuard implements FixedCheck {
  constructor(
    private readonly deps: {
      mail: Pick<MailService, 'route'>;
      autonomy: { for(input: AutonomyInput): Pick<AutonomyResolution, 'tier'> };
    },
  ) {}

  async evaluate(call: FixedCall): Promise<FloorHit | null> {
    if (call.action !== MAIL_ACTION) return null;
    const args = call.args && typeof call.args === 'object' ? (call.args as Record<string, unknown>) : {};
    const to = typeof args.to === 'string' ? args.to : '';
    let route: Route;
    try {
      route = await this.deps.mail.route(
        { threadId: call.scope.threadId ?? null, notebookId: call.scope.notebookId ?? null },
        to,
      );
    } catch (err) {
      // Not a thread to send to: the tool reports why, and nothing is sent. Anything else cannot be told apart
      // from a thread that is there, so it asks.
      if (
        err &&
        typeof err === 'object' &&
        'code' in err &&
        String((err as { code: unknown }).code).startsWith('mail.')
      )
        return null;
      throw err;
    }
    const tier = this.deps.autonomy.for({
      threadId: route.from.id,
      notebookId: route.from.notebook_id,
      private: route.senderPrivate,
    }).tier;
    return judge(route, tier);
  }
}
