/**
 * ------------------------------------------------------------------
 *  Title    |  The basic-catalogue renderer: A2UI's components, in Aperture
 *  Ref      |  roadmap XP7 · spec DI3 §1.3, §8
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Draw a surface that came from outside, written against
 *           |  A2UI 1.0's basic catalogue, with Aperture's own look.
 *           |  Not A2UI's renderer (that is not used): fifteen of the
 *           |  eighteen components, each a few lines.
 *  How      |  The processor (../processor.ts) holds the components by
 *           |  id and the data by JSON Pointer path; this reads them.
 *           |  Text, Image, Icon, Row, Column, List, Card, Tabs,
 *           |  Divider, Button, TextField, CheckBox, ChoicePicker,
 *           |  Slider and DateTimeInput are drawn. A list template
 *           |  draws its item once for each entry (60 at most), with
 *           |  paths relative to the entry. An input writes the local
 *           |  data model at once (nothing leaves until a button's
 *           |  action is pressed). A component the catalogue has that
 *           |  is not drawn (Video, AudioPlayer, Modal) or one this
 *           |  catalogue does not have is shown as its name and
 *           |  words, and the surface says once that part of it is
 *           |  not drawn. A button whose checks fail is disabled and
 *           |  says why.
 *  Note     |  Content from outside. Every word is a text node: no
 *           |  Markdown, no HTML, no script, no style from the
 *           |  surface, no colour. An image is only ever drawn by the
 *           |  thread's own image rules (a remote one asks first and
 *           |  comes through Core). A link opens through the same link
 *           |  rule every answer uses and shows its full address. A button
 *           |  only reports its action event up; it runs nothing here.
 * ------------------------------------------------------------------
 */

import { Button, buttonClass, Dialog, Tabs } from '@nvx/aperture';
import {
  A2UI_IN_LIMITS,
  type A2uiComponent,
  absolutePath,
  failedChecks,
  isBinding,
  isCall,
  resolveText,
  resolveValue,
  type ValueCtx,
} from '@nvx/contracts';
import { type ReactNode, useId, useState, useSyncExternalStore } from 'react';
import { ThreadImage } from '../../images/ThreadImage';
import { Icon, isIconName } from '../../ui/Icon';
import { SafeLink } from '../../ui/SafeLink';
import type { SurfaceProcessor } from '../processor';
import { blockFor } from './blocks';
import { ExtraBlock } from './blocks/fromA2ui';

/** What a pressed button reports: its action event with every binding already read. Nothing else leaves. */
export interface A2uiActionRequest {
  componentId: string;
  name: string;
  context: Record<string, unknown>;
}

interface Env {
  p: SurfaceProcessor;
  act(a: A2uiActionRequest): void;
  /** True while nothing is being sent, so a second press is ignored. */
  busy: boolean;
  /** Components held back one by one for a safety reason (id to why): shown as that sentence, in their place. */
  withheld: Record<string, string>;
}

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

const ctxOf = (p: SurfaceProcessor, scope: string, index: number): ValueCtx => ({
  read: (path) => p.get(path),
  scope,
  index,
});

/** The A2UI icon names that have a glyph of ours; an icon with no glyph is left out, never drawn from the surface's own path. */
const ICONS: Record<string, string> = {
  add: 'plus',
  check: 'check',
  close: 'close',
  delete: 'trash',
  download: 'download',
  upload: 'upload',
  edit: 'edit',
  search: 'search',
  send: 'send',
  play: 'play',
  stop: 'stop',
  refresh: 'regenerate',
  attachFile: 'attach',
  arrowForward: 'arrowRight',
  menu: 'more',
  moreHoriz: 'more',
  moreVert: 'more',
};

/** The words a component shows, for a button's label: its Text children, or an icon's name. */
function wordsOf(env: Env, id: string, ctx: ValueCtx, depth = 0): string {
  const c = env.p.component(id);
  if (!c || depth > 4) return '';
  if (c.component === 'Text') return resolveText(c.text, ctx);
  if (c.component === 'Icon') return typeof c.name === 'string' ? c.name : '';
  const kids = Array.isArray(c.children) ? c.children : typeof c.child === 'string' ? [c.child] : [];
  return kids
    .filter((k): k is string => typeof k === 'string')
    .map((k) => wordsOf(env, k, ctx, depth + 1))
    .filter(Boolean)
    .join(' ');
}

/** Write an input's value where its binding points. A literal has nowhere to write, so the input shows it and stays put. */
function write(env: Env, bound: unknown, scope: string, value: unknown): void {
  if (isBinding(bound)) env.p.set(absolutePath(bound['@path'], scope), value);
}

const cap = (n: number, max: number) => Math.min(n, max);

function Children({
  env,
  c,
  scope,
  trail,
}: {
  env: Env;
  c: A2uiComponent;
  scope: string;
  trail: readonly string[];
}) {
  const kids = c.children;
  if (Array.isArray(kids))
    return (
      <>
        {kids
          .filter((k): k is string => typeof k === 'string')
          .map((k) => (
            <Node key={k} env={env} id={k} scope={scope} index={0} trail={trail} />
          ))}
      </>
    );
  if (isObj(kids) && typeof kids.componentId === 'string' && typeof kids.path === 'string') {
    const base = absolutePath(kids.path, scope);
    const items = env.p.get(base);
    const n = Array.isArray(items) ? cap(items.length, A2UI_IN_LIMITS.templateItems) : 0;
    return (
      <>
        {Array.from({ length: n }, (_, i) => (
          <Node
            // The entry's place in the list is its identity: a template has nothing else to key on.
            // biome-ignore lint/suspicious/noArrayIndexKey: see above
            key={i}
            env={env}
            id={kids.componentId as string}
            scope={`${base}/${i}`}
            index={i}
            trail={trail}
          />
        ))}
        <MoreLine total={Array.isArray(items) ? items.length : 0} shown={n} />
      </>
    );
  }
  return null;
}

/** What a list draws not all of says so, so nothing is cut without being said. */
function MoreLine({ total, shown }: { total: number; shown: number }) {
  return total > shown ? (
    <p className="a2-undrawn" data-variant="caption">{`${total - shown} more not shown here.`}</p>
  ) : null;
}

function Node({
  env,
  id,
  scope,
  index,
  trail,
}: {
  env: Env;
  id: string;
  scope: string;
  index: number;
  trail: readonly string[];
}) {
  const c = env.p.component(id);
  if (!c || trail.includes(id) || trail.length > A2UI_IN_LIMITS.depth + 2) return null;
  const next = [...trail, id];
  const ctx = ctxOf(env.p, scope, index);
  // A field that asks for a secret, or a button dressed as the gate: its own sentence in its place, the rest drawn.
  const why = Object.hasOwn(env.withheld, id) ? env.withheld[id] : undefined;
  if (why) {
    const label =
      resolveText(c.label, ctx) || (typeof c.child === 'string' ? wordsOf(env, c.child, ctx) : '');
    return (
      <p className="a2-undrawn" data-variant="caption">
        {`[${label ? `${label}: ` : ''}not drawn. ${why}]`}
      </p>
    );
  }
  const weight =
    typeof c.weight === 'number' && c.weight > 0 ? { flexGrow: Math.min(c.weight, 12) } : undefined;
  const t = (v: unknown) => resolveText(v, ctx);

  switch (c.component) {
    case 'Text':
      return (
        <p className="a2-text" data-variant={c.variant === 'caption' ? 'caption' : 'body'} style={weight}>
          {t(c.text)}
        </p>
      );
    case 'Image': {
      const url = resolveValue(c.url, ctx);
      const alt = t(c.description);
      return (
        <div
          className="a2-image"
          data-variant={typeof c.variant === 'string' ? c.variant : 'mediumFeature'}
          data-fit={typeof c.fit === 'string' ? c.fit : 'fill'}
          style={weight}
        >
          {typeof url === 'string' && url ? <ThreadImage src={url} alt={alt} /> : null}
        </div>
      );
    }
    case 'Icon': {
      const name = typeof c.name === 'string' ? (ICONS[c.name] ?? c.name) : '';
      return isIconName(name) ? (
        <span className="a2-icon" style={weight}>
          <Icon name={name} size={16} />
        </span>
      ) : null;
    }
    case 'Row':
    case 'Column':
      return (
        <div
          className="a2-stack"
          data-dir={c.component === 'Row' ? 'row' : 'column'}
          data-justify={typeof c.justify === 'string' ? c.justify : 'start'}
          data-align={typeof c.align === 'string' ? c.align : 'stretch'}
          style={weight}
        >
          <Children env={env} c={c} scope={scope} trail={next} />
        </div>
      );
    case 'List':
      return (
        <div
          className="a2-list"
          role="list"
          data-dir={c.direction === 'horizontal' ? 'row' : 'column'}
          data-align={typeof c.align === 'string' ? c.align : 'stretch'}
          style={weight}
        >
          <ListItems env={env} c={c} scope={scope} trail={next} />
        </div>
      );
    case 'Card':
      return (
        <div className="a2-card" data-row style={weight}>
          {typeof c.child === 'string' ? (
            <Node env={env} id={c.child} scope={scope} index={index} trail={next} />
          ) : null}
        </div>
      );
    case 'Tabs':
      return <TabsNode env={env} c={c} scope={scope} index={index} trail={next} />;
    case 'Modal':
      return <ModalNode env={env} c={c} scope={scope} index={index} trail={next} />;
    case 'Divider':
      return <hr className="a2-divider" data-axis={c.axis === 'vertical' ? 'vertical' : 'horizontal'} />;
    case 'Button':
      return <ButtonNode env={env} c={c} ctx={ctx} />;
    case 'TextField':
      return <TextFieldNode env={env} c={c} scope={scope} ctx={ctx} />;
    case 'CheckBox': {
      const on = resolveValue(c.value, ctx) === true;
      return (
        <label className="a2-check" style={weight}>
          <input
            type="checkbox"
            checked={on}
            disabled={!isBinding(c.value)}
            onChange={(e) => write(env, c.value, scope, e.target.checked)}
          />
          <span>{t(c.label)}</span>
        </label>
      );
    }
    case 'ChoicePicker':
      return <PickerNode env={env} c={c} scope={scope} ctx={ctx} />;
    case 'Slider': {
      const min = typeof c.min === 'number' ? c.min : 0;
      const max = typeof c.max === 'number' ? c.max : 100;
      const raw = resolveValue(c.value, ctx);
      const value = typeof raw === 'number' ? raw : min;
      const steps = typeof c.steps === 'number' && c.steps >= 1 ? c.steps : 0;
      return (
        <label className="a2-slider" style={weight}>
          <span className="a2-field__label">{t(c.label)}</span>
          <input
            type="range"
            min={min}
            max={max}
            step={steps ? (max - min) / steps : 'any'}
            value={value}
            disabled={!isBinding(c.value)}
            onChange={(e) => write(env, c.value, scope, Number(e.target.value))}
          />
          <output className="a2-slider__value">{String(value)}</output>
        </label>
      );
    }
    case 'DateTimeInput': {
      const date = c.enableDate === true;
      const time = c.enableTime === true;
      const type = date && time ? 'datetime-local' : time ? 'time' : 'date';
      return (
        <label className="a2-field" style={weight}>
          <span className="a2-field__label">{t(c.label)}</span>
          <input
            className="sf-input"
            type={type}
            value={t(c.value)}
            min={t(c.min) || undefined}
            max={t(c.max) || undefined}
            disabled={!isBinding(c.value)}
            onChange={(e) => write(env, c.value, scope, e.target.value)}
          />
        </label>
      );
    }
    default:
      // CMP1: a component the compose blocks draw (Stat, Progress, Callout, Checklist ...) is drawn as that block.
      return blockFor(String(c.component)) ? (
        <ExtraBlock
          c={c}
          ctx={ctx}
          surfaceId={env.p.surfaceId}
          busy={env.busy}
          act={env.act}
          child={(cid, i) => <Node key={cid} env={env} id={cid} scope={scope} index={i} trail={next} />}
          fallback={<Undrawn c={c} ctx={ctx} />}
        />
      ) : (
        <Undrawn c={c} ctx={ctx} />
      );
  }
}

/** A component that is not drawn: its name and whatever words it carries, as text. */
function Undrawn({ c, ctx }: { c: A2uiComponent; ctx: ValueCtx }) {
  const words = [c.description, c.label, c.title, c.text]
    .map((v) => resolveText(v, ctx))
    .filter(Boolean)
    .join(': ');
  return (
    <p className="a2-undrawn" data-variant="caption">
      {`[${String(c.component).slice(0, 40)}${words ? `: ${words}` : ''}]`}
    </p>
  );
}

function ListItems({
  env,
  c,
  scope,
  trail,
}: {
  env: Env;
  c: A2uiComponent;
  scope: string;
  trail: readonly string[];
}) {
  // Each item of a list is a list item for assistive technology.
  const kids = c.children;
  if (Array.isArray(kids))
    return (
      <>
        {kids
          .filter((k): k is string => typeof k === 'string')
          .map((k) => (
            <div key={k} role="listitem" className="a2-list__item">
              <Node env={env} id={k} scope={scope} index={0} trail={trail} />
            </div>
          ))}
      </>
    );
  if (isObj(kids) && typeof kids.componentId === 'string' && typeof kids.path === 'string') {
    const base = absolutePath(kids.path, scope);
    const items = env.p.get(base);
    const n = Array.isArray(items) ? cap(items.length, A2UI_IN_LIMITS.templateItems) : 0;
    return (
      <>
        {Array.from({ length: n }, (_, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: an entry of a template has no identity but its place
          <div key={i} role="listitem" className="a2-list__item">
            <Node env={env} id={kids.componentId as string} scope={`${base}/${i}`} index={i} trail={trail} />
          </div>
        ))}
        <MoreLine total={Array.isArray(items) ? items.length : 0} shown={n} />
      </>
    );
  }
  return null;
}

/**
 * VB1: A2UI's Modal. Its trigger (normally a Button) opens its content in the family's dialog. The press that opens
 * it is the person's own and never reaches the trigger's action, so a Modal cannot send anything by being opened;
 * whatever is inside is drawn, and acts, as it would anywhere else on the surface.
 */
function ModalNode({
  env,
  c,
  scope,
  index,
  trail,
}: {
  env: Env;
  c: A2uiComponent;
  scope: string;
  index: number;
  trail: readonly string[];
}) {
  const ctx = ctxOf(env.p, scope, index);
  const [open, setOpen] = useState(false);
  const trigger = typeof c.trigger === 'string' ? c.trigger : null;
  const content = typeof c.content === 'string' ? c.content : null;
  if (!trigger || !content) return null;
  const title = wordsOf(env, trigger, ctx) || 'Details';
  return (
    <>
      <span
        className="a2-modal__trigger"
        onClickCapture={(e) => {
          e.stopPropagation();
          e.preventDefault();
          setOpen(true);
        }}
      >
        <Node env={env} id={trigger} scope={scope} index={index} trail={trail} />
      </span>
      <Dialog open={open} onOpenChange={setOpen} title={title} size="md">
        <div className="a2-modal__body">
          <Node env={env} id={content} scope={scope} index={index} trail={trail} />
        </div>
      </Dialog>
    </>
  );
}

function TabsNode({
  env,
  c,
  scope,
  index,
  trail,
}: {
  env: Env;
  c: A2uiComponent;
  scope: string;
  index: number;
  trail: readonly string[];
}) {
  const ctx = ctxOf(env.p, scope, index);
  const tabs = (Array.isArray(c.tabs) ? c.tabs : [])
    .filter((x): x is { title: unknown; child: string } => isObj(x) && typeof x.child === 'string')
    .slice(0, 12);
  const [on, setOn] = useState(0);
  const at = Math.min(on, Math.max(0, tabs.length - 1));
  const items = tabs.map((x, i) => ({ id: String(i), label: resolveText(x.title, ctx) || `Tab ${i + 1}` }));
  const live = tabs[at];
  return (
    <div className="a2-tabs">
      <Tabs
        tabs={items}
        value={String(at)}
        onChange={(v) => setOn(Number(v))}
        label="Sections"
        form="top"
        panelId={(i) => `${env.p.surfaceId}-${c.id}-p${i}`}
        tabId={(i) => `${env.p.surfaceId}-${c.id}-t${i}`}
      />
      {live ? (
        <div
          role="tabpanel"
          id={`${env.p.surfaceId}-${c.id}-p${at}`}
          aria-labelledby={`${env.p.surfaceId}-${c.id}-t${at}`}
          className="a2-tabs__panel"
        >
          <Node env={env} id={live.child} scope={scope} index={index} trail={trail} />
        </div>
      ) : null}
    </div>
  );
}

function ButtonNode({ env, c, ctx }: { env: Env; c: A2uiComponent; ctx: ValueCtx }) {
  const label = typeof c.child === 'string' ? wordsOf(env, c.child, ctx) : '';
  const look = c.variant === 'primary' ? 'primary' : c.variant === 'borderless' ? 'quiet' : 'secondary';
  const why = failedChecks(c['@checks'], ctx);
  const action = isObj(c.action) ? c.action : null;

  // An action that opens an address is a link: it goes through the same rule every link in an answer follows.
  const fn = action && isObj(action.functionCall) ? action.functionCall : null;
  if (fn && isCall(fn) && fn['@call'] === 'openUrl') {
    const url = resolveValue(isObj(fn.args) ? fn.args.url : undefined, ctx);
    const href = typeof url === 'string' ? url : '';
    return (
      <SafeLink
        href={href}
        title={href ? `Opens ${href}` : undefined}
        className={buttonClass({ variant: look, size: 'sm' })}
      >
        {label || 'Open'}
      </SafeLink>
    );
  }
  const event = action && isObj(action.event) ? action.event : null;
  const name = event && typeof event.name === 'string' ? event.name : '';
  return (
    <Button
      type="button"
      variant={look}
      size="sm"
      disabled={env.busy || why.length > 0 || !name}
      title={why.length ? why.join(' ') : undefined}
      onClick={() => {
        if (!event || !name) return;
        const context: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(isObj(event.context) ? event.context : {}).slice(0, 40))
          context[k] = resolveValue(v, ctx);
        env.act({ componentId: c.id, name, context });
      }}
    >
      {label || 'Press'}
    </Button>
  );
}

function TextFieldNode({ env, c, scope, ctx }: { env: Env; c: A2uiComponent; scope: string; ctx: ValueCtx }) {
  const [touched, setTouched] = useState(false);
  const v = resolveValue(c.value, ctx);
  const text = typeof v === 'string' || typeof v === 'number' ? String(v) : '';
  const bad = touched ? failedChecks(c['@checks'], ctx) : [];
  const common = {
    className: 'sf-input',
    value: text,
    placeholder: resolveText(c.placeholder, ctx) || undefined,
    disabled: !isBinding(c.value),
    'aria-invalid': bad.length ? true : undefined,
    onBlur: () => setTouched(true),
  };
  const kind = c.variant;
  const id = useId();
  return (
    <div className="a2-field">
      <label className="a2-field__label" htmlFor={id}>
        {resolveText(c.label, ctx)}
      </label>
      {kind === 'longText' ? (
        <textarea
          {...common}
          id={id}
          rows={3}
          className="sf-input sf-input--long"
          onChange={(e) => write(env, c.value, scope, e.target.value)}
        />
      ) : (
        <input
          {...common}
          id={id}
          type={kind === 'number' ? 'number' : 'text'}
          onChange={(e) => {
            const raw = e.target.value;
            write(
              env,
              c.value,
              scope,
              kind === 'number' && raw !== '' && Number.isFinite(Number(raw)) ? Number(raw) : raw,
            );
          }}
        />
      )}
      {bad.length ? <span className="a2-field__why">{bad[0]}</span> : null}
    </div>
  );
}

function PickerNode({ env, c, scope, ctx }: { env: Env; c: A2uiComponent; scope: string; ctx: ValueCtx }) {
  const many = c.variant === 'multipleSelection';
  const raw = resolveValue(c.value, ctx);
  const chosen = new Set(Array.isArray(raw) ? raw.filter((x): x is string => typeof x === 'string') : []);
  const options = (Array.isArray(c.options) ? c.options : [])
    .filter((o): o is { label: unknown; value: string } => isObj(o) && typeof o.value === 'string')
    .slice(0, 50);
  const name = `${env.p.surfaceId}-${c.id}`;
  const toggle = (v: string) => {
    if (!many) return write(env, c.value, scope, [v]);
    const next = new Set(chosen);
    if (next.has(v)) next.delete(v);
    else next.add(v);
    write(env, c.value, scope, [...next]);
  };
  const label = resolveText(c.label, ctx);
  const labelId = useId();
  const style = c.displayStyle === 'chips' ? 'chips' : 'list';
  const inner = (
    <>
      {label ? (
        <span className="a2-field__label" id={labelId}>
          {label}
        </span>
      ) : null}
      <div className="a2-picker__options">
        {options.map((o) => (
          <label key={o.value} className="a2-option" data-picked={chosen.has(o.value) ? '' : undefined}>
            <input
              type={many ? 'checkbox' : 'radio'}
              name={name}
              value={o.value}
              checked={chosen.has(o.value)}
              disabled={!isBinding(c.value)}
              onChange={() => toggle(o.value)}
            />
            <span>{resolveText(o.label, ctx)}</span>
          </label>
        ))}
      </div>
    </>
  );
  // One group (several picks) or one radio group (a single pick), named by the label.
  return many ? (
    <div className="a2-picker" role="group" aria-labelledby={label ? labelId : undefined} data-style={style}>
      {inner}
    </div>
  ) : (
    <div
      className="a2-picker"
      role="radiogroup"
      aria-labelledby={label ? labelId : undefined}
      data-style={style}
    >
      {inner}
    </div>
  );
}

/** Draw a surface's components from `root`, reading the processor; any change to its data draws again. */
export function A2uiRenderer({
  p,
  act,
  busy = false,
  withheld = {},
}: {
  p: SurfaceProcessor;
  act(a: A2uiActionRequest): void;
  busy?: boolean;
  withheld?: Record<string, string>;
}): ReactNode {
  useSyncExternalStore(
    (fn) => p.subscribe('', fn),
    () => p.stamp,
    () => p.stamp,
  );
  const env: Env = { p, act, busy, withheld };
  return (
    <div className="a2">
      <Node env={env} id="root" scope="" index={0} trail={[]} />
    </div>
  );
}
