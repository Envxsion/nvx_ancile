/**
 * ------------------------------------------------------------------
 *  Title    |  Surface kind: form
 *  Ref      |  roadmap DI1, GU1 · spec DI3 §3.2
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Collect several small facts at once: text, long text,
 *           |  numbers, a slider, one or many of a list, an on or off
 *           |  switch, a date, a time, a path in the working folder.
 *  How      |  Native inputs in a real <form>: Tab moves, Enter sends,
 *           |  and nothing needs a pointer. Values live in the
 *           |  processor at `/values/<field id>` and are checked as
 *           |  the person types with the same closed list of checks
 *           |  Core uses (required, min, max, length, one_of, email,
 *           |  url: no regex); the button stays off until every
 *           |  check passes and says what is wrong beside the field.
 *           |  There is no field type for a secret.
 *  Note     |  TODO(phase-5): the `file` field is a text path for now;
 *           |  it becomes the file picker, inside the working folder.
 *           |  Times are the browser's own control (12-hour or 24-hour
 *           |  by the person's system setting).
 * ------------------------------------------------------------------
 */

import { Button, Input, Select, TextArea } from '@nvx/aperture';
import { type FormField, fieldProblem } from '@nvx/contracts';
import { useSurfaceValue } from '../processor';
import type { KindProps } from './types';

const INPUT_TYPE: Record<string, string> = {
  text: 'text',
  number: 'number',
  range: 'range',
  date: 'date',
  time: 'time',
  file: 'text',
};

export function Form({ p, interactive, waiting = true, sending, onAnswer, onDismiss }: KindProps) {
  const root = p.root ?? { id: 'root', component: 'Form' };
  const fields = useSurfaceValue<FormField[]>(p, '/fields') ?? [];
  const values = useSurfaceValue<Record<string, unknown>>(p, '/values') ?? {};
  const problems = fields.map((f) => fieldProblem(f, values[f.id]));
  const ready = interactive && !sending && problems.every((x) => x === null);
  const set = (id: string, v: unknown) => p.set(`/values/${id}`, v);

  return (
    <form
      className="sf-form"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        if (ready) onAnswer({ values });
      }}
    >
      <p className="sf__ask">{String(p.resolve(root.ask) ?? '')}</p>
      <div className="sf-fields">
        {fields.map((f, i) => {
          const v = values[f.id];
          const id = `sf-${p.surfaceId}-${f.id}`;
          const bad = problems[i];
          const common = {
            id,
            disabled: !interactive,
            'aria-invalid': bad ? true : undefined,
            'aria-describedby': bad ? `${id}-why` : undefined,
          };
          let control: React.ReactNode;
          if (f.type === 'long')
            control = (
              <TextArea
                {...common}
                className="sf-input--long"
                rows={3}
                value={String(v ?? '')}
                onChange={(e) => set(f.id, e.target.value)}
              />
            );
          else if (f.type === 'switch')
            control = (
              <input
                {...common}
                type="checkbox"
                role="switch"
                aria-checked={v === true}
                className="sf-switch"
                checked={v === true}
                onChange={(e) => set(f.id, e.target.checked)}
              />
            );
          else if (f.type === 'one')
            control = (
              <Select {...common} value={String(v ?? '')} onChange={(e) => set(f.id, e.target.value)}>
                <option value="">Choose one</option>
                {(f.options ?? []).map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.label}
                  </option>
                ))}
              </Select>
            );
          else if (f.type === 'many')
            control = (
              <span className="sf-many" role="group" aria-label={f.label}>
                {(f.options ?? []).map((o) => {
                  const on = Array.isArray(v) && v.includes(o.id);
                  return (
                    <label key={o.id} className="sf-many__item">
                      <input
                        type="checkbox"
                        checked={on}
                        disabled={!interactive}
                        onChange={() => {
                          const now = Array.isArray(v) ? (v as string[]) : [];
                          set(f.id, on ? now.filter((x) => x !== o.id) : [...now, o.id]);
                        }}
                      />
                      <span>{o.label}</span>
                    </label>
                  );
                })}
              </span>
            );
          else if (f.type === 'range')
            control = (
              <input
                {...common}
                type="range"
                className="sf-input"
                value={v === undefined || v === null ? '' : String(v)}
                onChange={(e) => set(f.id, e.target.value === '' ? '' : Number(e.target.value))}
              />
            );
          else
            control = (
              <Input
                {...common}
                type={INPUT_TYPE[f.type] ?? 'text'}
                value={v === undefined || v === null ? '' : String(v)}
                onChange={(e) =>
                  set(
                    f.id,
                    f.type === 'number' || f.type === 'range'
                      ? e.target.value === ''
                        ? ''
                        : Number(e.target.value)
                      : e.target.value,
                  )
                }
              />
            );
          return (
            <div key={f.id} className="sf-field" data-type={f.type}>
              <label className="sf-field__label" htmlFor={id}>
                {f.label}
                {f.checks?.required ? (
                  <span className="sf-field__req" data-text="meta">
                    {' '}
                    (needed)
                  </span>
                ) : null}
              </label>
              {control}
              {bad ? (
                <span className="sf-field__why" id={`${id}-why`}>
                  {bad}
                </span>
              ) : null}
            </div>
          );
        })}
      </div>
      {interactive ? (
        <div className="sf__row">
          <Button type="submit" variant="primary" size="sm" disabled={!ready} busy={sending}>
            {String(p.resolve(root.submit) ?? 'Send')}
          </Button>
          <Button type="button" variant="quiet" size="sm" disabled={sending} onClick={onDismiss}>
            {waiting ? 'Use the default' : 'Not now'}
          </Button>
        </div>
      ) : null}
    </form>
  );
}
