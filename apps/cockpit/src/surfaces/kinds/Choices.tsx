/**
 * ------------------------------------------------------------------
 *  Title    |  Surface kind: choices
 *  Ref      |  roadmap DI1, GU1 · spec DI3 §3, §3.1
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Let the person pick when the options are easier to
 *           |  judge seen than described: one or many options, each
 *           |  with an optional note and preview, an optional free
 *           |  answer, and one slider that drives every motion
 *           |  preview as it moves.
 *  How      |  Native radio or checkbox inputs, so the keyboard works
 *           |  with no code of ours. The options, the pick and the
 *           |  slider are read from the processor by path. Only ids
 *           |  and the slider's value are sent; a label is never an
 *           |  answer. Every word of the model's is a text node. When
 *           |  nothing is waiting the options are shown and the
 *           |  default is marked.
 * ------------------------------------------------------------------
 */

import { Button } from '@nvx/aperture';
import type { SurfaceAnswer, SurfaceChoiceOption, SurfaceTune } from '@nvx/contracts';
import type { ReactNode } from 'react';
import { Preview } from '../previews/Preview';
import { useSurfaceValue } from '../processor';
import type { KindProps } from './types';

/** The options' group: one to pick (a radio group) or several (a group of checkboxes), named by the question. */
function Group({ many, labelledBy, children }: { many: boolean; labelledBy: string; children: ReactNode }) {
  return many ? (
    <div className="sf-options" role="group" aria-labelledby={labelledBy}>
      {children}
    </div>
  ) : (
    <div className="sf-options" role="radiogroup" aria-labelledby={labelledBy}>
      {children}
    </div>
  );
}

export function Choices({ p, interactive, waiting = true, sending, onAnswer, onDismiss }: KindProps) {
  const root = p.root ?? { id: 'root', component: 'Choices' };
  const options = useSurfaceValue<SurfaceChoiceOption[]>(p, '/options') ?? [];
  const picked = useSurfaceValue<string | string[] | null>(p, '/picked');
  const tune = useSurfaceValue<SurfaceTune | undefined>(p, '/tune');
  const other = useSurfaceValue<string>(p, '/other') ?? '';
  const many = root.pick === 'many';
  const chosen = new Set(Array.isArray(picked) ? picked : picked ? [picked] : []);
  const name = `sf-${p.surfaceId}`;
  const ready = interactive && !sending && (chosen.size > 0 || other.trim() !== '');

  const toggle = (id: string) => {
    if (!many) return p.set('/picked', id);
    const next = new Set(chosen);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    p.set('/picked', [...next]);
  };

  const send = () => {
    const a: SurfaceAnswer = {};
    if (chosen.size) a.picked = many ? [...chosen] : [...chosen][0];
    if (other.trim() && root.other === true) a.other = other.trim();
    if (tune) a.tune = tune.value;
    onAnswer(a);
  };

  return (
    <form
      className="sf-choices"
      onSubmit={(e) => {
        e.preventDefault();
        if (ready) send();
      }}
    >
      <p className="sf__ask" id={`${name}-ask`}>
        {String(p.resolve(root.ask) ?? '')}
      </p>
      {tune ? (
        <label className="sf-tune">
          <span className="sf-tune__label">{tune.label}</span>
          <input
            type="range"
            min={tune.min}
            max={tune.max}
            step={tune.step ?? 1}
            value={tune.value}
            disabled={!interactive}
            onChange={(e) => p.set('/tune/value', Number(e.target.value))}
          />
          <output className="sf-tune__value">{`${tune.value}${tune.unit ? ` ${tune.unit}` : ''}`}</output>
        </label>
      ) : null}
      <Group many={many} labelledBy={`${name}-ask`}>
        {options.map((o) => (
          <label key={o.id} className="sf-option" data-row data-picked={chosen.has(o.id) ? '' : undefined}>
            <input
              type={many ? 'checkbox' : 'radio'}
              name={name}
              value={o.id}
              checked={chosen.has(o.id)}
              disabled={!interactive}
              onChange={() => toggle(o.id)}
            />
            <span className="sf-option__text">
              <span className="sf-option__label">{o.label}</span>
              {o.note ? <span className="sf-option__note">{o.note}</span> : null}
            </span>
            {o.preview ? <Preview preview={o.preview} ms={tune?.value} /> : null}
          </label>
        ))}
      </Group>
      {root.other === true ? (
        <label className="sf-other">
          <span className="sf-other__label">Something else</span>
          <input
            type="text"
            className="sf-input"
            value={other}
            maxLength={2000}
            disabled={!interactive}
            onChange={(e) => p.set('/other', e.target.value)}
          />
        </label>
      ) : null}
      {interactive ? (
        <div className="sf__row">
          <Button type="submit" variant="primary" size="sm" disabled={!ready} busy={sending}>
            Send answer
          </Button>
          <Button type="button" variant="quiet" size="sm" disabled={sending} onClick={onDismiss}>
            {waiting ? 'Use the default' : 'Not now'}
          </Button>
        </div>
      ) : null}
    </form>
  );
}
