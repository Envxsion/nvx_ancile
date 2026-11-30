/**
 * ------------------------------------------------------------------
 *  Title    |  Correct this
 *  Ref      |  spec S5-FC5 (FC5)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Under a claim the evidence contradicts: rewrite just that
 *           |  sentence from the cited evidence, as a new version of the
 *           |  answer (a branch), and show what changed.
 *  How      |  One claim per press (Free). While it runs the button is
 *           |  busy. The result is a short diff under the claim, a line
 *           |  naming other claims that may lean on the old sentence, and
 *           |  a toast; the new version is reached with the answer's
 *           |  version switcher. A refusal (code, a table, evidence
 *           |  removed) is shown as the toast Core's error gives.
 *  Note     |  TODO(phase-6): Pro seam.
 * ------------------------------------------------------------------
 */

import { Button } from '@nvx/aperture';
import type { CorrectClaimResponse } from '@nvx/contracts';
import { useState } from 'react';
import { ApiCallError, api } from '../lib/api';
import { keys } from '../lib/data';
import { queryClient } from '../lib/query';
import { notify } from '../state/notify';

/** Each piece with where it starts in the sentence, a key that never repeats. */
const keyed = (diff: CorrectClaimResponse['diff']) => {
  let at = 0;
  return diff.map((p) => {
    const out = { p, at };
    at += p.text.length + 1;
    return out;
  });
};

export type CorrectState =
  | { phase: 'idle' }
  | { phase: 'busy' }
  | { phase: 'done'; result: CorrectClaimResponse }
  | { phase: 'refused'; title: string; hint: string };

/** What sits under a claim: the button, its busy look, the diff, or why nothing was written. */
export function CorrectView({ state, onRun }: { state: CorrectState; onRun?: () => void }) {
  if (state.phase === 'done') {
    const done = state.result;
    return (
      <div className="claim-card__score" data-correction>
        <p style={{ overflowWrap: 'anywhere' }}>
          {keyed(done.diff).map(({ p, at }) =>
            p.type === 'add' ? (
              <ins key={at} className="diff__ins">
                {p.text}
              </ins>
            ) : p.type === 'del' ? (
              <del key={at} className="diff__del">
                {p.text}
              </del>
            ) : (
              <span key={at}>{p.text}</span>
            ),
          )}
        </p>
        {done.evidence_changed > 0 ? <p>Some of this evidence has changed since the check.</p> : null}
        {done.evidence_removed > 0 ? <p>Evidence from removed sources was left out.</p> : null}
        {done.may_affect.length > 0 ? (
          <p style={{ overflowWrap: 'anywhere' }}>
            Other claims may depend on the old sentence: {done.may_affect.map((o) => o.text).join(' · ')}
          </p>
        ) : null}
      </div>
    );
  }
  return (
    <div className="claim-card__score">
      <Button type="button" variant="link" busy={state.phase === 'busy'} onClick={onRun}>
        Correct this
      </Button>
      {state.phase === 'refused' ? (
        <p className="claim-card__why" role="status" style={{ overflowWrap: 'anywhere' }}>
          {state.title}. {state.hint}
        </p>
      ) : null}
    </div>
  );
}

export function CorrectThis({ messageId, claimId }: { messageId: string; claimId: string }) {
  const [state, setState] = useState<CorrectState>({ phase: 'idle' });

  const run = async () => {
    setState({ phase: 'busy' });
    try {
      const r = await api.post<CorrectClaimResponse>(`/messages/${messageId}/correct`, { claim_id: claimId });
      setState({ phase: 'done', result: r });
      void queryClient.invalidateQueries({ queryKey: keys.thread(r.thread_id) });
      notify({
        level: 'success',
        title: 'Corrected as a new version of the answer',
        body: 'The original is unchanged. Use the version switcher on the answer to move between them.',
      });
    } catch (error) {
      if (error instanceof ApiCallError)
        setState({ phase: 'refused', title: error.body.error.title, hint: error.body.error.hint });
      else
        setState({
          phase: 'refused',
          title: "The correction didn't reach Core",
          hint: 'Check that NVX Ancile is running, then try again.',
        });
    }
  };

  return <CorrectView state={state} onRun={() => void run()} />;
}
