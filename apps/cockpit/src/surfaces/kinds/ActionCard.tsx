/**
 * ------------------------------------------------------------------
 *  Title    |  Surface kind: action card
 *  Ref      |  roadmap DI1, GU1 · spec DI3 §3, §8
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Offer up to three things NVX Ancile can do next, and
 *           |  let the person do one. Offered, not done.
 *  How      |  Each button runs a registry action, only from a real
 *           |  press or key on that button: never a timer, a data
 *           |  update, a default or a model. The labels are the
 *           |  model's words, drawn as text; the registry action
 *           |  behind each is shown to Core only as an id. The first
 *           |  action is never destructive (the checker refuses it).
 *           |  If nothing here knows how to run an action yet the
 *           |  card says so quietly and does nothing else.
 * ------------------------------------------------------------------
 */

import { Button } from '@nvx/aperture';
import { useSurfaceValue } from '../processor';
import type { KindProps } from './types';

interface Act {
  id: string;
  label: string;
  action: string;
}

export function ActionCard({ p, onAct, sending }: KindProps) {
  const root = p.root ?? { id: 'root', component: 'Action' };
  const actions = useSurfaceValue<Act[]>(p, '/actions') ?? [];
  return (
    <div className="sf-action">
      <p className="sf__ask">{String(p.resolve(root.title) ?? '')}</p>
      <p className="sf__note">{String(p.resolve(root.why) ?? '')}</p>
      <div className="sf__row">
        {actions.map((a, i) => (
          <Button
            key={a.id}
            type="button"
            variant={i === 0 ? 'primary' : 'secondary'}
            size="sm"
            disabled={sending}
            onClick={() => onAct(a.id, a.action)}
          >
            {a.label}
          </Button>
        ))}
      </div>
      <ul className="sf__note" aria-label="What each button runs">
        {actions.map((a) => (
          <li key={a.id}>{`${a.label} runs ${a.action}`}</li>
        ))}
      </ul>
    </div>
  );
}
