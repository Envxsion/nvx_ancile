/**
 * ------------------------------------------------------------------
 *  Title    |  Row controls
 *  Ref      |  ST1 §5.1 (spec ST1)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The control for one registry row, drawn from what the
 *           |  row declares: a choice, a switch, a slider, or one of
 *           |  the few things only the Cockpit can draw (snippets,
 *           |  every shortcut, custom CSS, a Pro block, a button).
 *  How      |  The same component serves the group page, search
 *           |  results and the gallery, so a control looks and acts
 *           |  the same wherever a row appears. A choice with long
 *           |  words becomes a list, so it never runs past its row.
 *  Note     |  The accent hues below are data a person picks from, so
 *           |  this file is on the token guard's list (as the old
 *           |  Appearance group was).
 * ------------------------------------------------------------------
 */

import { Button, buttonClass, Input, Segmented, Select, Switch } from '@nvx/aperture';
import type { Dnd } from '@nvx/contracts/dnd';
import { addressOf, type ChoiceOption, type SettingEntry } from '@nvx/contracts/settings-registry';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { type CSSProperties, useState } from 'react';
import { StartCardControl } from '../../help/StartCard';
import { useHelp } from '../../help/store';
import { api } from '../../lib/api';
import { DndControl } from '../../notify/DndControl';
import { editionOf } from '../../pro/edition';
import { ProNudge } from '../../pro/ProNudge';
import { resetLayout } from '../../state/layoutActions';
import { Range } from '../../ui/controls';
import { Icon } from '../../ui/Icon';
import { lazyHost } from '../../ui/lazyHost';
import { CustomCssEditor } from './CustomCss';
import { Glance } from './glances';
import { JobModelControl } from './JobModel';
import { ShortcutsList } from './Keyboard';
import { formatRange } from './model';
import { AccentPreview } from './Previews';
import { PanelHost } from './panels';
import { AboutYou, DefaultModelPicker, RunSetupButton } from './pointers';
import { LocationControl, ScheduleControl, ThemesControl } from './WorldControls';

/** K2a: Keystone's trigger words; loaded when the row is drawn. */
const TriggersControl = lazyHost(() => import('../../keystone/TriggersControl'), 'TriggersControl');
/** K4a: the commands you marked to ask for a hold or a typed name. */
const FrictionControl = lazyHost(() => import('../../keystone/FrictionControl'), 'FrictionControl');

const ACCENT_SWATCH: Record<string, string> = {
  ultraviolet: '#9d86ff',
  iris: '#8ea4ff',
  orchid: '#d28bff',
  rose: '#ff7fa6',
  ember: '#ff8f66',
  jade: '#4fd69e',
  graphite: '#d7dbe2',
};

const keyOf = (v: unknown) => String(v);

/** Words too long for side-by-side options: a list is steadier at every width. */
const tooLong = (options: readonly ChoiceOption[]) =>
  options.length > 5 || options.reduce((n, o) => n + o.label.length, 0) > 38;

function Choice({
  entry,
  options,
  value,
  small,
  onChange,
}: {
  entry: SettingEntry;
  options: readonly ChoiceOption[];
  value: unknown;
  small: boolean;
  onChange: (v: unknown) => void;
}) {
  const pick = (k: string) => onChange(options.find((o) => keyOf(o.value) === k)?.value);
  if (tooLong(options))
    return (
      <Select
        size="sm"
        className="st-select"
        aria-label={entry.label}
        value={keyOf(value)}
        onChange={(e) => pick(e.target.value)}
      >
        {options.map((o) => (
          <option key={keyOf(o.value)} value={keyOf(o.value)}>
            {o.label}
          </option>
        ))}
      </Select>
    );
  return (
    <Segmented
      label={entry.label}
      value={keyOf(value)}
      onChange={pick}
      options={options.map((o) => ({ value: keyOf(o.value), label: o.label }))}
      {...(small ? { size: 'sm' as const } : {})}
    />
  );
}

function Swatches({
  entry,
  options,
  value,
  onChange,
}: {
  entry: SettingEntry;
  options: readonly ChoiceOption[];
  value: unknown;
  onChange: (v: unknown) => void;
}) {
  return (
    <>
      <AccentPreview />
      <div className="swatches" role="radiogroup" aria-label={entry.label}>
        {options.map((o) => (
          <button
            key={keyOf(o.value)}
            type="button"
            role="radio"
            aria-checked={value === o.value}
            className="swatch"
            style={{ '--swatch': ACCENT_SWATCH[keyOf(o.value)] } as CSSProperties}
            onClick={() => onChange(o.value)}
          >
            <span className="swatch__chip" aria-hidden="true" />
            <span className="swatch__label">{o.label}</span>
          </button>
        ))}
      </div>
    </>
  );
}

/** Snippets: a trigger and the text it stands for. */
function SnippetsEditor({ value, onChange }: { value: unknown; onChange: (v: unknown) => void }) {
  const list = (Array.isArray(value) ? value : []) as { trigger: string; text: string }[];
  const [trigger, setTrigger] = useState(';');
  const [text, setText] = useState('');
  const valid = /^;[a-z0-9-]{1,24}$/.test(trigger) && text.trim().length > 0;
  return (
    <div className="snippets st-snippets">
      {list.length === 0 ? <p className="mute snippets__empty">No snippets yet.</p> : null}
      {list.map((s) => (
        <div key={s.trigger} className="snippet">
          <code className="snippet__trigger">{s.trigger}</code>
          <span className="snippet__text">{s.text}</span>
          <Button
            type="button"
            variant="link-danger"
            onClick={() => onChange(list.filter((x) => x.trigger !== s.trigger))}
          >
            Remove
          </Button>
        </div>
      ))}
      <form
        className="snippet snippet--new"
        onSubmit={(e) => {
          e.preventDefault();
          if (!valid) return;
          onChange([...list.filter((x) => x.trigger !== trigger), { trigger, text }]);
          setTrigger(';');
          setText('');
        }}
      >
        <Input
          size="sm"
          mono
          value={trigger}
          onChange={(e) => setTrigger(e.target.value.toLowerCase())}
          aria-label="Trigger"
        />
        <Input
          size="sm"
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="The text it stands for"
          aria-label="Snippet text"
        />
        <Button type="submit" size="sm" disabled={!valid}>
          Add snippet
        </Button>
      </form>
    </div>
  );
}

/** A Pro row in the free edition shows what Pro adds; where Pro is on, the control is not built yet. */
export function ProLocked({ entry }: { entry: SettingEntry }) {
  const details = useQuery({
    queryKey: ['license', 'details'],
    queryFn: () =>
      api.get<{ build: 'free' | 'pro'; status: { tier: 'free' | 'pro' | 'max_access' }; seat?: boolean }>(
        '/license/details',
      ),
    staleTime: Number.POSITIVE_INFINITY, // the licence announces itself on the bus (license.changed)
    retry: false,
  });
  const build = details.data?.build ?? null;
  const edition = editionOf(details.data);
  if (edition === 'pro')
    return (
      <p className="st-later">
        <Icon name="clock" size={13} />
        <span>Not available yet. It arrives with the theme studio update.</span>
      </p>
    );
  return <ProNudge what={entry.line} build={build} noSeat={details.data?.seat === false} />;
}

/** A row that lives inside another row's panel: search and an address take you there. */
function Jump({ entry }: { entry: SettingEntry }) {
  return (
    <Link
      to="/settings/$group"
      params={{ group: entry.group }}
      hash={addressOf(entry)}
      className={buttonClass({ size: 'sm' })}
    >
      Show
    </Link>
  );
}

/** A value that belongs to one notebook or one thread: where to change it, in words. */
function Where({ where }: { where: 'notebook' | 'thread' }) {
  return (
    <span className="st-where mute">
      {where === 'notebook' ? 'Set in the notebook’s menu' : 'Set in the thread’s menu'}
    </span>
  );
}

export function RowControl({
  entry,
  value,
  onChange,
  glance = false,
  result = false,
}: {
  entry: SettingEntry;
  value: unknown;
  onChange: (v: unknown) => void;
  /** An essential panel row shows its summary here, and the panel itself in its section. */
  glance?: boolean;
  /** In search results a panel is not drawn: the row says where it is and takes you there. */
  result?: boolean;
}) {
  const c = entry.control;
  switch (c.kind) {
    case 'choice':
      return c.display === 'swatches' ? (
        <Swatches entry={entry} options={c.options} value={value} onChange={onChange} />
      ) : (
        <Choice entry={entry} options={c.options} value={value} small={!!c.small} onChange={onChange} />
      );
    case 'toggle':
      return <Switch label={entry.label} checked={value === true} onChange={onChange} />;
    case 'range':
      return (
        <Range
          label={entry.label}
          value={typeof value === 'number' ? value : c.min}
          min={c.min}
          max={c.max}
          step={c.step}
          onChange={onChange}
          format={(v) => formatRange(c.unit, v)}
        />
      );
    case 'custom':
      switch (c.id) {
        case 'snippets':
          return <SnippetsEditor value={value} onChange={onChange} />;
        case 'shortcuts':
          return <ShortcutsList />;
        case 'customCss':
          return <CustomCssEditor />;
        case 'proLocked':
          return <ProLocked entry={entry} />;
        case 'helpReset':
          return <HelpResetButton />;
        case 'startCard':
          return <StartCardControl />;
        case 'resetLayout':
          return <ResetLayoutButton />;
        case 'schedule':
          return <ScheduleControl value={value} onChange={onChange} />;
        case 'themes':
          return <ThemesControl value={value} onChange={onChange} />;
        case 'location':
          return <LocationControl value={value} onChange={onChange} />;
        case 'runSetup':
          return <RunSetupButton />;
        case 'modelId':
          return <DefaultModelPicker value={value} onChange={onChange} />;
        case 'aboutYou':
          return <AboutYou />;
        case 'dnd':
          return <DndControl value={value as Dnd | undefined} onChange={onChange} />;
        case 'keystoneTriggers':
          return <TriggersControl value={value} onChange={onChange} />;
        case 'keystoneFriction':
          return <FrictionControl value={value} onChange={onChange} />;
        case 'jobModel':
          return <JobModelControl entry={entry} value={value} onChange={onChange} />;
      }
      return null;
    case 'panel':
      if (result) return <Jump entry={entry} />;
      return glance && c.glance ? <Glance id={c.id} section={entry.section} /> : <PanelHost id={c.id} />;
    case 'jump':
      return <Jump entry={entry} />;
    case 'where':
      return <Where where={c.where} />;
  }
}

/** The way back from a lost panel: the same action as Ctrl+K, the title bar's menu and the key. */
function ResetLayoutButton() {
  return (
    <Button type="button" size="sm" onClick={resetLayout}>
      Reset layout
    </Button>
  );
}

function HelpResetButton() {
  const reset = useHelp((s) => s.resetHelp);
  const [done, setDone] = useState(false);
  return (
    <Button
      type="button"
      size="sm"
      onClick={() => {
        reset();
        setDone(true);
      }}
    >
      {done ? 'Tours will show again' : 'Show the tours again'}
    </Button>
  );
}

/** Rows whose control needs the whole width under the words. */
export const isWide = (e: SettingEntry, glance = false, result = false): boolean => {
  const c = e.control;
  if (c.kind === 'panel') return !glance && !result;
  if (c.kind === 'custom')
    return !['helpReset', 'resetLayout', 'runSetup', 'modelId', 'aboutYou', 'startCard'].includes(c.id);
  return c.kind === 'choice' && c.display === 'swatches';
};
