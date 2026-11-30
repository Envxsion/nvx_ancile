/**
 * ------------------------------------------------------------------
 *  Title    |  Keystone: an action card as the preview row
 *  Ref      |  K4a · DI3c · spec DI3 §6.3
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Show what a card offers the way a chain's preview row
 *           |  does: for each button, what it really runs, which rung
 *           |  decides it, what it asks first and what Undo there is.
 *           |  Nothing runs from a card without that line.
 *  How      |  Each button is read as a command step (actionCard.ts).
 *           |  A press (1) checks the facts again: if they differ from
 *           |  the ones drawn, it says what changed and waits for a
 *           |  second press; (2) asks Core's permission gate, with the
 *           |  surface's own taint, on the registry action it names;
 *           |  (3) runs the action through the same function the
 *           |  palette's commands use (verbs.ts), and (4) raises the
 *           |  notice with its Undo where there is one. An action that
 *           |  takes something away asks for a second press first. A
 *           |  command the person marked to need a hold or its name is
 *           |  not run from a card: the card says to use the list.
 *  Note     |  The labels are the model's words, drawn as text; the
 *           |  registry name beside each is the truth. A safety-class
 *           |  action is never run from here (the registry's flag).
 * ------------------------------------------------------------------
 */

import { Button } from '@nvx/aperture';
import { SURFACE_TAINTED_LINE, type Surface } from '@nvx/contracts';
import { useRef, useState } from 'react';
import { notify } from '../state/notify';
import { usePrefs } from '../state/prefs';
import { pressSurface } from '../surfaces/api';
import { type CardAction, type CardRow, cardRow, changedWords } from './actionCard';
import { runRegistryAction } from './verbs';

export type PressVerdict = { outcome: 'allow' | 'ask' | 'deny'; reason?: string };

export function ActionCardRow({
  surface,
  rung,
  press = (id, actionId) => pressSurface(id, actionId),
  run = runRegistryAction,
}: {
  surface: Surface;
  rung: 1 | 2 | 3;
  /** How a press is decided: Core's permission gate by default. */
  press?: (surfaceId: string, actionId: string) => Promise<PressVerdict>;
  /** How an allowed action is run: the palette's own function by default. */
  run?: (registryId: string) => boolean;
}) {
  const spec = surface.spec as { title?: string; why?: string; actions?: CardAction[] };
  const actions = spec.actions ?? [];
  const friction = usePrefs((s) => s.prefs.keyboard.friction) ?? {};
  const rows = actions.map((a) => cardRow(a, friction));
  // What was drawn first is what the person judged: a press compares against it.
  const saw = useRef<Map<string, CardRow>>(new Map());
  for (const r of rows) if (!saw.current.has(r.id)) saw.current.set(r.id, r);
  const [armed, setArmed] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<string | null>(null);

  const go = async (a: CardAction) => {
    const now = cardRow(a, usePrefs.getState().prefs.keyboard.friction ?? {});
    const first = saw.current.get(a.id) ?? now;
    if (now.blocked) return setNote(now.blocked);
    // A card whose facts changed since it was drawn asks again, and says what changed.
    if (first.view.fingerprint !== now.view.fingerprint) {
      saw.current.set(a.id, now);
      setArmed(a.id);
      return setNote(`${changedWords(first, now)} Press it again to go ahead.`);
    }
    if (now.view.asks === 'hold' || now.view.asks === 'type')
      return setNote(
        'You marked this command to need a hold or its name, so it is not run from a card. Run it from the list.',
      );
    // Taking something away, or a card suggested after reading outside content, needs a second deliberate press.
    if ((now.view.asks === 'enter' || surface.tainted) && armed !== a.id) {
      setArmed(a.id);
      return setNote(
        surface.tainted
          ? 'This was suggested after reading outside content. Press it again to go ahead.'
          : 'This takes something away. Press it again to go ahead.',
      );
    }
    setBusy(true);
    setNote(null);
    try {
      const verdict = await press(surface.id, a.id);
      if (verdict.outcome === 'ask')
        return setNote(`NVX Ancile needs your approval first. ${verdict.reason ?? ''}`.trim());
      if (verdict.outcome === 'deny') return setNote(verdict.reason ?? 'That is not allowed here.');
      if (!run(a.action))
        return setNote('This cannot be done from here yet. Use Keystone to do it yourself.');
      setDone(a.id);
      setArmed(null);
      // The command's own Undo, as the bar's commands give it: a notice that always shows, for ten seconds.
      notify({
        level: 'success',
        title: now.runs,
        body: 'Done.',
        ttlMs: 10_000,
        ...(now.view.undo === 'toggle' ? { undo: () => void run(a.action) } : {}),
      });
    } catch {
      setNote('That did not go through. Try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <figure className="sf keystone__card" data-kind="action" data-rung={rung}>
      <figcaption className="sf__prov" data-text="meta">
        Suggested by the model
        {surface.private ? ' · stays on this computer' : ''}
        {surface.tainted ? ` · ${SURFACE_TAINTED_LINE}` : ''}
      </figcaption>
      <p className="sf__ask">{String(spec.title ?? '')}</p>
      <p className="sf__note">{String(spec.why ?? '')}</p>
      <ul className="keystone__card-rows" aria-label="What each button does">
        {actions.map((a, i) => {
          const r = rows[i] as CardRow;
          return (
            <li key={a.id} className="keystone__card-row" data-armed={armed === a.id || undefined}>
              <Button
                type="button"
                variant={i === 0 ? 'primary' : 'secondary'}
                size="sm"
                disabled={busy || !!r.blocked}
                onClick={() => void go(a)}
              >
                {a.label}
              </Button>
              <span className="keystone__card-facts" data-text="meta">
                <span>{`Runs ${r.runs}`}</span>
                <span>{`Decided by ${r.decidedBy}`}</span>
                <span>{r.blocked ?? r.undo}</span>
              </span>
            </li>
          );
        })}
      </ul>
      {done ? (
        <p className="sf__state" role="status">
          {`Done: ${rows.find((r) => r.id === done)?.runs ?? 'that'}.`}
        </p>
      ) : null}
      {note ? (
        <p className="sf__state" role="status">
          {note}
        </p>
      ) : null}
    </figure>
  );
}
