/**
 * ------------------------------------------------------------------
 *  Title    |  The need-to-know cards: ask and trim
 *  Ref      |  SC4 · contracts/needToKnow.ts (UR3) · SC34.md §2
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Say what the need-to-know check found in text leaving a
 *           |  Sensitive notebook, never the text itself. The ask
 *           |  section sits inside the approval card (layer 5): the
 *           |  kinds of detail found, where it is going, what it is
 *           |  for, and, when nobody said, a field to say it. The trim
 *           |  line sits in the run's step: what the agent was asked
 *           |  to remove before anything left.
 *  How      |  Both read a NeedToKnowInfo (kinds, counts, unsure kinds,
 *           |  destination, purpose, what settled it). A purpose is
 *           |  saved with POST /safety/purpose and holds for the rest
 *           |  of the run. Loaded lazily: neither is in the entry.
 *  Note     |  The approval card claims safety from the arbiter; the
 *           |  trim line claims nothing (a quiet line in the step).
 * ------------------------------------------------------------------
 */

import { Button, TextArea } from '@nvx/aperture';
import type { DetailKind, NeedToKnowInfo } from '@nvx/contracts/safety';
import { DETAIL_WORDS } from '@nvx/contracts/safety';
import { useId, useState } from 'react';
import { ApiCallError, api } from '../lib/api';
import { Icon } from '../ui/Icon';
import '../styles/needToKnow.css';

const RUNG_WORDS: Partial<Record<NeedToKnowInfo['rung'], string>> = {
  rules: 'Checked by fixed rules: no decision model answered.',
  rewrite_used: 'The agent already wrote it again once.',
  larger_model: 'A larger model looked at what the first check was unsure of.',
  no_purpose: 'Nobody has said what this run is sending things for.',
};

/** "account numbers (2)", with "not sure" for a kind the model could not settle. */
function KindList({ info }: { info: NeedToKnowInfo }) {
  if (!info.kinds.length) return null;
  return (
    <ul className="ntk__kinds" aria-label="Kinds of detail found">
      {info.kinds.map((k: DetailKind) => {
        const n = info.counts?.[k];
        return (
          <li key={k} className="ntk__kind">
            <span>{DETAIL_WORDS[k]}</span>
            {n ? (
              <span className="ntk__count" data-num>
                {n}
              </span>
            ) : null}
            {info.unsure.includes(k) ? <span className="ntk__unsure">not sure</span> : null}
          </li>
        );
      })}
    </ul>
  );
}

export type PurposeState = 'idle' | 'saving' | 'saved' | { error: string };

/** The run's stated purpose: saved for the rest of the run, so the next message is checked against it. */
function PurposeForm({
  runId,
  initial = 'idle',
  initialText = '',
}: {
  runId: string;
  initial?: PurposeState;
  initialText?: string;
}) {
  const id = useId();
  const [text, setText] = useState(initialText);
  const [state, setState] = useState<PurposeState>(initial);
  const save = async () => {
    setState('saving');
    try {
      await api.post('/safety/purpose', { run_id: runId, purpose: text.trim() });
      setState('saved');
    } catch (e) {
      setState({
        error:
          e instanceof ApiCallError
            ? e.body.error.title
            : 'It did not reach Core. Check NVX Ancile is running.',
      });
    }
  };
  if (state === 'saved')
    return (
      <p className="ntk__saved" role="status">
        <Icon name="check" size={13} /> Saved. What this run sends next is checked against it.
      </p>
    );
  return (
    <div className="ntk__purpose-form">
      <label htmlFor={id} className="ntk__label">
        What is it for?
      </label>
      <TextArea
        id={id}
        className="ntk__input"
        rows={2}
        maxLength={500}
        value={text}
        placeholder="For example: tell the supplier the invoice is paid"
        onChange={(e) => setText(e.target.value)}
      />
      <div className="ntk__purpose-row">
        {typeof state === 'object' ? (
          <span className="ntk__error" role="alert">
            {state.error}
          </span>
        ) : null}
        <Button
          type="button"
          variant="quiet"
          size="sm"
          disabled={text.trim().length < 3 || state === 'saving'}
          onClick={() => void save()}
        >
          {state === 'saving' ? 'Saving' : 'Save the purpose'}
        </Button>
      </div>
    </div>
  );
}

/** Inside the approval card: what the check found, where it is going, and what it is for. */
export function NeedToKnowAsk({
  info,
  runId,
  purposeState,
  purposeText,
}: {
  info: NeedToKnowInfo;
  runId?: string | undefined;
  /** Stories only: the purpose field's state when it is drawn. */
  purposeState?: PurposeState;
  purposeText?: string;
}) {
  const rung = RUNG_WORDS[info.rung];
  return (
    <section className="ntk ntk--ask" aria-label="What the need-to-know check found">
      <p className="ntk__head">
        <Icon name="shield" size={13} />
        <span>
          From a Sensitive notebook to <strong>{info.destination}</strong>
        </span>
      </p>
      <KindList info={info} />
      {info.purpose ? (
        <p className="ntk__purpose">
          <span className="ntk__label">For</span> {info.purpose}
        </p>
      ) : runId ? (
        <PurposeForm
          runId={runId}
          {...(purposeState && { initial: purposeState })}
          {...(purposeText && { initialText: purposeText })}
        />
      ) : (
        <p className="ntk__purpose">No purpose was given.</p>
      )}
      {rung ? <p className="ntk__rung">{rung}</p> : null}
    </section>
  );
}

/** While the section's code loads (it is a lazy chunk): one quiet line in its place. */
export function NeedToKnowLoading() {
  return (
    <p className="ntk ntk__rung" role="status">
      Reading what the need-to-know check found
    </p>
  );
}

/** In the run's step: what the agent was asked to take out before the message left. */
export function NeedToKnowTrim({ info }: { info: NeedToKnowInfo }) {
  return (
    <section className="ntk ntk--trim" aria-label="Trimmed before it left">
      <p className="ntk__head">
        <Icon name="shield" size={13} />
        <span>Trimmed before it left for {info.destination}</span>
      </p>
      <KindList info={info} />
      <p className="ntk__rung">
        The agent was asked to write it again without these. Only the rewritten text goes; nothing left yet.
      </p>
    </section>
  );
}

/** The step's one-line summary of a trim: the kinds, never the text. */
export function trimSummary(info: NeedToKnowInfo): string {
  const words = info.kinds.map((k) => DETAIL_WORDS[k]);
  return `Trimmed before it left: ${words.join(', ') || 'detail it did not need'}`;
}
