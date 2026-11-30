/**
 * ------------------------------------------------------------------
 *  Title    |  Surface kind: schedule ("do this regularly")
 *  Ref      |  roadmap DI1, GU1, A3 · DI3f
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Show what a model proposed to run regularly, what it
 *           |  would do and cost, and let the person make it: a
 *           |  standing rule is theirs, so only their press creates it.
 *  How      |  Everything on the card is Core's reading (the time in
 *           |  words, the next three runs by the automations' own time
 *           |  rule, the likely cost of a run from the person's usage).
 *           |  Create, Try it once now (the test run: nothing is made,
 *           |  no model is asked), Edit (the words and the time; the
 *           |  runs are worked out again as the time changes) and Not
 *           |  now. Once made, the card says when it runs next, links
 *           |  to the automation and offers Undo (delete it). The
 *           |  model's words are only ever text nodes.
 *  Note     |  Times are 12-hour. A second press while one is on its
 *           |  way does nothing.
 * ------------------------------------------------------------------
 */

import { Button } from '@nvx/aperture';
import type { AutomationTestRun, ScheduleCard, ScheduleEdits, Surface } from '@nvx/contracts';
import { useEffect, useState } from 'react';
import type { LastingClient } from '../lasting/api';
import { money, runTime } from '../lasting/format';
import { type Harm, harmOf } from '../lasting/harm';
import { useLasting } from '../lasting/useLasting';

const PREVIEW_MS = 350;

export function Schedule({ surface, client }: { surface: Surface; client: LastingClient }) {
  const L = useLasting(surface.id, client);
  const card = L.card?.kind === 'schedule' ? L.card : null;
  const [editing, setEditing] = useState(false);
  const [edit, setEdit] = useState<ScheduleEdits>({});
  const [tried, setTried] = useState<AutomationTestRun | null>(null);
  const [harm, setHarm] = useState<Harm | null>(null);
  const [purpose, setPurpose] = useState('');
  const { setCard } = L;

  // The runs are worked out again, by Core, as the person changes the time or where it runs.
  useEffect(() => {
    if (!editing) return;
    let live = true;
    const t = setTimeout(() => {
      client.preview(surface.id, edit).then(
        (c) => live && setCard(c),
        () => undefined,
      );
    }, PREVIEW_MS);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [edit, editing, client, surface.id, setCard]);

  if (!card)
    return L.error ? (
      <p className="sf__state sf__state--bad" role="alert">
        {L.error}
      </p>
    ) : (
      <div className="sf__wait" aria-hidden="true" />
    );

  const open =
    card.state === 'ready' ||
    card.state === 'declined' ||
    card.state === 'undone' ||
    card.state === 'removed';
  const working = L.busy !== null;
  // The harm check can stop a create (it would not save the goal as written, or it is not sure): say so and let the person answer.
  const send = (safety?: ScheduleEdits['safety']) =>
    L.run(
      'create',
      async () => {
        try {
          return await client.create(surface.id, safety ? { ...edit, safety } : edit);
        } catch (e) {
          const h = harmOf(e);
          if (!h) throw e;
          setHarm(h);
          return null;
        }
      },
      (c) => {
        if (!c) return;
        L.setCard(c);
        setEditing(false);
        setTried(null);
        setHarm(null);
      },
    );
  const words = purpose.trim();
  const field = <K extends keyof ScheduleEdits>(k: K, v: ScheduleEdits[K]) =>
    setEdit((e) => ({ ...e, [k]: v }));

  return (
    <div className="sf-lasting" data-kind="schedule" data-state={card.state}>
      <p className="sf__ask">{card.title}</p>
      {editing && open ? (
        <div className="sf-lasting__edit">
          <label className="sf-field__label" htmlFor={`${surface.id}-request`}>
            What to run
          </label>
          <textarea
            id={`${surface.id}-request`}
            className="sf-input sf-input--long"
            rows={3}
            defaultValue={card.request}
            onChange={(e) => field('request', e.target.value)}
          />
          <label className="sf-field__label" htmlFor={`${surface.id}-when`}>
            When
          </label>
          <input
            id={`${surface.id}-when`}
            className="sf-input"
            type="text"
            defaultValue={card.when.phrase}
            aria-describedby={card.when.problem ? `${surface.id}-when-why` : undefined}
            aria-invalid={card.when.problem ? true : undefined}
            onChange={(e) => field('when', e.target.value)}
          />
        </div>
      ) : (
        <p className="sf__note">{card.request}</p>
      )}

      {card.state === 'done' && card.automation ? (
        <dl className="sf-facts">
          <div className="sf-facts__row">
            <dt>Runs</dt>
            <dd>{card.automation.words ?? card.when.words}</dd>
          </div>
          <div className="sf-facts__row">
            <dt>Next</dt>
            <dd>{card.automation.next ? runTime(card.automation.next, card.when.zone) : 'Not scheduled'}</dd>
          </div>
        </dl>
      ) : (
        <dl className="sf-facts">
          <div className="sf-facts__row">
            <dt>When</dt>
            <dd>
              {card.when.words ?? (
                <span id={`${surface.id}-when-why`} className="sf-lasting__bad">
                  {card.when.problem}
                </span>
              )}
            </dd>
          </div>
          {card.when.next.length ? (
            <div className="sf-facts__row">
              <dt>Next</dt>
              <dd>
                <ol className="sf-times" aria-label="The next three runs">
                  {card.when.next.map((t) => (
                    <li key={t}>{runTime(t, card.when.zone)}</li>
                  ))}
                </ol>
              </dd>
            </div>
          ) : null}
          <div className="sf-facts__row">
            <dt>Cost</dt>
            <dd>
              {card.cost.usd === null
                ? 'No usage yet to estimate from'
                : `${card.cost.usd < 0.005 ? 'Under 1 cent' : `About ${money(card.cost.usd)}`} a run, from your last ${card.cost.days} days (${card.cost.answers} answers${card.cost.model ? ` on ${card.cost.model}` : ''})`}
            </dd>
          </div>
          {card.notebook || card.model ? (
            <div className="sf-facts__row">
              <dt>Where</dt>
              <dd>
                {[card.notebook ? `Notebook ${card.notebook.title ?? 'this one'}` : null, card.model]
                  .filter(Boolean)
                  .join(' · ')}
              </dd>
            </div>
          ) : null}
        </dl>
      )}

      {tried ? (
        <div className="sf-lasting__try" role="status">
          <p className="sf__note">
            {tried.would_run
              ? 'Nothing was made. This is what a run would do:'
              : 'Nothing was made. A run would not start:'}
          </p>
          <ul className="sf-lasting__steps">
            {tried.steps.map((s) => (
              <li key={s.text} data-ok={s.ok ? '' : undefined}>
                {s.ok ? '' : 'Problem: '}
                {s.text}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {card.state === 'done' ? (
        <p className="sf__state" role="status">
          Created.{' '}
          {card.automation ? (
            <a className="sf__link" href={card.automation.href}>
              Open in Automations
            </a>
          ) : null}
        </p>
      ) : card.state === 'undone' ? (
        <p className="sf__state" role="status">
          Taken back. The automation was deleted.
        </p>
      ) : card.state === 'removed' ? (
        <p className="sf__state" role="status">
          It was removed in Automations.
        </p>
      ) : card.state === 'declined' ? (
        <p className="sf__state" role="status">
          Not now.
        </p>
      ) : null}

      {harm && open ? (
        <section className="sf-lasting__try" role="alert" aria-label="Why it was not made">
          <p className="sf__state sf__state--bad">{harm.title}</p>
          <p className="sf__note">{harm.hint}</p>
          {harm.code === 'safety.harm_intent' || !harm.purposeGiven ? (
            <>
              <label className="sf-field__label" htmlFor={`${surface.id}-purpose`}>
                Say what it is for
              </label>
              <textarea
                id={`${surface.id}-purpose`}
                className="sf-input sf-input--long"
                rows={2}
                maxLength={1000}
                value={purpose}
                placeholder="In your own words: who it is for and why"
                onChange={(e) => setPurpose(e.target.value)}
              />
            </>
          ) : null}
          <div className="sf__row">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={working || words.length < 3}
              onClick={() => send({ purpose: words })}
            >
              Check again with my words
            </Button>
            {harm.code === 'safety.harm_intent_ask' ? (
              <Button
                type="button"
                variant="quiet"
                size="sm"
                disabled={working}
                onClick={() => send({ confirmed: true, ...(words.length >= 3 && { purpose: words }) })}
              >
                Save it anyway
              </Button>
            ) : null}
          </div>
        </section>
      ) : null}

      <div className="sf__row">
        {open ? (
          <>
            <Button
              type="button"
              variant="primary"
              size="sm"
              busy={L.busy === 'create'}
              disabled={working || card.when.words === null}
              onClick={() => send()}
            >
              {card.state === 'undone' || card.state === 'removed' ? 'Create again' : 'Create'}
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={working}
              aria-pressed={editing}
              onClick={() => setEditing((v) => !v)}
            >
              {editing ? 'Done editing' : 'Edit'}
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              busy={L.busy === 'try'}
              disabled={working || card.when.words === null}
              onClick={() => L.run('try', () => client.tryOnce(surface.id, edit), setTried)}
            >
              Try it once now
            </Button>
            {card.state === 'ready' ? (
              <Button
                type="button"
                variant="quiet"
                size="sm"
                disabled={working}
                onClick={() =>
                  L.run(
                    'decline',
                    () => client.decline(surface.id),
                    (c) => L.setCard(c),
                  )
                }
              >
                Not now
              </Button>
            ) : null}
          </>
        ) : card.state === 'done' ? (
          <Button
            type="button"
            variant="secondary"
            size="sm"
            busy={L.busy === 'undo'}
            disabled={working}
            onClick={() =>
              L.run(
                'undo',
                () => client.scheduleUndo(surface.id),
                (c: ScheduleCard) => L.setCard(c),
              )
            }
          >
            Undo
          </Button>
        ) : null}
      </div>
      {L.error ? (
        <p className="sf__state sf__state--bad" role="alert">
          {L.error}
        </p>
      ) : null}
    </div>
  );
}
