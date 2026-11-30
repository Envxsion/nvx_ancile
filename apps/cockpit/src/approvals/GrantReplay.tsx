/**
 * ------------------------------------------------------------------
 *  Title    |  What would this have allowed
 *  Ref      |  G3 (Free part; spec SB4) · DESIGN.md §5.6
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Before a permission is saved, show what it would have
 *           |  done over the last 30 days: how many asks it would have
 *           |  saved, and, more to the point, anything you declined
 *           |  that it would now let through.
 *  How      |  POST /grants/replay on the pattern as it stands. A
 *           |  link opens it, so the approval card stays quiet until
 *           |  someone wants the answer. The result is words first,
 *           |  then the few things it would have allowed most.
 *  Note     |  It says what it cannot see: a decision keeps a
 *           |  fingerprint of a request's details, not the details,
 *           |  so only the action and the place are compared. Policies
 *           |  and safety floors are reported as staying refused,
 *           |  never as loosened.
 * ------------------------------------------------------------------
 */

import { Button } from '@nvx/aperture';
import { type GrantScope, grantActionFor, type ReplayGrantResult } from '@nvx/contracts';
import { useMutation } from '@tanstack/react-query';
import { useEffect } from 'react';
import { ApiCallError, api } from '../lib/api';

const n = (v: number) => v.toLocaleString('en-GB');
const times = (v: number, one: string, many: string) => `${n(v)} ${v === 1 ? one : many}`;

/** The replay in sentences, most important first. Exported for tests. */
export function replayLines(r: ReplayGrantResult): { text: string; tone?: 'warn' }[] {
  const c = r.counts;
  const lines: { text: string; tone?: 'warn' }[] = [];
  const est = r.sampled ? 'About ' : '';
  if (c.you_declined)
    lines.push({
      text: `${est}${times(c.you_declined, 'request', 'requests')} you declined. This would now allow ${c.you_declined === 1 ? 'it' : 'them'}.`,
      tone: 'warn',
    });
  if (c.would_have_allowed)
    lines.push({
      text: `${est}${times(c.would_have_allowed, 'request', 'requests')} you approved by hand. This would have saved asking.`,
    });
  if (c.unanswered)
    lines.push({ text: `${est}${times(c.unanswered, 'request', 'requests')} nobody answered in time.` });
  if (c.already_allowed)
    lines.push({
      text: `${est}${n(c.already_allowed)} already allowed without asking. Nothing changes for those.`,
    });
  if (c.still_refused)
    lines.push({
      text: `${est}${n(c.still_refused)} refused by a policy or a safety floor. Those stay refused.`,
    });
  if (c.still_asks) lines.push({ text: `${est}${n(c.still_asks)} critical. Critical actions always ask.` });
  return lines;
}

export function GrantReplay({
  action,
  pattern,
  scope,
  threadId,
  notebookId,
}: {
  /** The action of the request ("fs.write"); the saved permission's action follows the pattern. */
  action: string;
  pattern: string;
  scope: GrantScope;
  threadId?: string | null | undefined;
  notebookId?: string | null | undefined;
}) {
  const run = useMutation({
    mutationFn: () =>
      api.post<ReplayGrantResult>('/grants/replay', {
        action_pattern: grantActionFor(pattern, action),
        resource_pattern: pattern,
        scope,
        ...(threadId && { thread_id: threadId }),
        ...(notebookId && { notebook_id: notebookId }),
      }),
  });
  // A different pattern or scope is a different question: the old answer is dropped, not shown for it.
  // biome-ignore lint/correctness/useExhaustiveDependencies: reset is stable; these are the question
  useEffect(() => run.reset(), [pattern, scope, action, threadId, notebookId]);
  const r = run.data;
  return (
    <div className="grant-replay">
      {r ? null : (
        <Button type="button" variant="link-quiet" onClick={() => run.mutate()} disabled={run.isPending}>
          {run.isPending ? 'Looking back' : 'What would this have allowed?'}
        </Button>
      )}
      {run.isError ? (
        <p className="grant-replay__note" role="alert">
          {run.error instanceof ApiCallError
            ? run.error.body.error.title
            : 'The last 30 days could not be read.'}{' '}
          <Button type="button" variant="link-quiet" onClick={() => run.mutate()}>
            Try again
          </Button>
        </p>
      ) : null}
      {r ? (
        <section className="grant-replay__result" aria-label="What this would have allowed">
          <h4 className="grant-replay__title">Over the last {r.window_days} days</h4>
          {r.matched === 0 ? (
            <p>Nothing matched this, so saving it would have changed nothing.</p>
          ) : (
            <ul className="grant-replay__lines">
              {replayLines(r).map((l) => (
                <li key={l.text} data-tone={l.tone}>
                  {l.text}
                </li>
              ))}
            </ul>
          )}
          {r.examples.length ? (
            <ul className="grant-replay__examples" aria-label="Most often">
              {r.examples.slice(0, 3).map((e) => (
                <li key={`${e.outcome}${e.resource}`}>
                  <code data-num>{e.resource}</code>
                  <span className="mute" data-num>
                    {' '}
                    {e.outcome === 'denied'
                      ? 'declined'
                      : e.outcome === 'expired'
                        ? 'unanswered'
                        : 'approved'}{' '}
                    {e.count}x
                  </span>
                </li>
              ))}
            </ul>
          ) : null}
          <p className="grant-replay__note" data-text="meta">
            Matched on the action and where it acted. NVX Ancile keeps a fingerprint of a request's details,
            not the details, so those are not compared.
            {r.sampled ? ` Estimated from ${n(r.examined)} of ${n(r.total)} decisions.` : ''}
          </p>
          <Button type="button" variant="link-quiet" onClick={() => run.reset()}>
            Hide
          </Button>
        </section>
      ) : null}
    </div>
  );
}
