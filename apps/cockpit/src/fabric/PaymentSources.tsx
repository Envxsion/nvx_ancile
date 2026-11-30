/**
 * ------------------------------------------------------------------
 *  Title    |  Payment sources
 *  Ref      |  roadmap PS1, FB1 · docs/models.md (Payment sources) ·
 *           |  contracts/paymentSources.ts (UR3)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  For each model family you can pay for two or more ways,
 *           |  the sources in the order NVX Ancile uses them, a limit
 *           |  on each with a live meter, and what to do when every
 *           |  one is at its limit.
 *  How      |  Settings › Models › Spend and limits, row
 *           |  models.paymentSources. Drag a row by its handle (it
 *           |  lifts, then settles), or focus the handle and press
 *           |  Alt+Up or Alt+Down. Every change saves at once and can
 *           |  be undone from its notice. The view is drawn from a
 *           |  snapshot so the gallery can draw every state.
 *  Note     |  Quiet by default: where a number comes from, its lag and
 *           |  "may be lower" sit in the meter's tooltip; the privacy
 *           |  rule sits behind the help mark.
 * ------------------------------------------------------------------
 */

import { Button, Input, Select, Switch } from '@nvx/aperture';
import {
  ALL_OUT_CHOICES,
  type AllOutChoice,
  BILLING_WORDS,
  type FabricSnapshot,
  type FabricSource,
  familyName,
  limitWords,
  type OrderEntry,
  type PaymentOrder,
  READING_WORDS,
  type SourceLimit,
  type SourceMeter,
} from '@nvx/contracts';
import { Reorder, useDragControls } from 'motion/react';
import { useEffect, useId, useRef, useState } from 'react';
import { ApiCallError, localError } from '../lib/api';
import { useConnection } from '../lib/connection';
import { notify } from '../state/notify';
import { ErrorState } from '../ui/ErrorState';
import { Icon } from '../ui/Icon';
import { Skeleton, Tip } from '../ui/primitives';
import { Meter } from '../usage/Meter';
import { clearOrder, clockWords, meterTone, saveOrder, useFabric } from './api';
import '../styles/fabric.css';

type Order = FabricSnapshot['orders'][number];

const ALL_OUT_WORDS: Record<AllOutChoice, string> = {
  wait: 'Wait for the first reset',
  ask: 'Ask me',
  cheaper: 'Use a cheaper model',
};

/** The live panel: reads Core, saves to Core. */
export function PaymentSourcesGroup() {
  const q = useFabric();
  const offline = useConnection((s) => s.status === 'offline');
  if (q.isPending) return <Skeleton lines={4} label="Reading payment sources" />;
  if (q.isError && !q.data)
    return (
      <ErrorState
        error={
          q.error instanceof ApiCallError
            ? q.error.body
            : localError('http.unexpected', 'Payment sources could not be read', 'Try again in a moment.', '')
        }
        retry="always"
        onRetry={() => q.refetch()}
      />
    );
  return (
    <PaymentSourcesView
      snapshot={q.data as FabricSnapshot}
      readOnly={offline}
      onSave={save}
      onReset={reset}
    />
  );
}

async function save(next: PaymentOrder, previous: Order): Promise<void> {
  try {
    await saveOrder(next);
    notify({
      level: 'info',
      title: `Saved the order for ${familyName(next.family)}`,
      undo: () =>
        void (previous.saved ? saveOrder(stripSaved(previous)) : clearOrder(previous.family)).catch(
          () => undefined,
        ),
    });
  } catch (err) {
    notify({
      level: 'error',
      title: err instanceof ApiCallError ? err.body.error.title : 'The order was not saved',
      body: err instanceof ApiCallError ? err.body.error.hint : 'Try again in a moment.',
    });
  }
}

async function reset(family: string): Promise<void> {
  try {
    await clearOrder(family);
  } catch {
    notify({ level: 'error', title: 'The order was not reset', body: 'Try again in a moment.' });
  }
}

const stripSaved = ({ saved: _s, ...o }: Order): PaymentOrder => o;

export function PaymentSourcesView({
  snapshot,
  readOnly = false,
  onSave,
  onReset,
  lifted,
}: {
  snapshot: FabricSnapshot;
  /** Core is away: the last snapshot, nothing can be changed. */
  readOnly?: boolean;
  onSave: (next: PaymentOrder, previous: Order) => void | Promise<void>;
  onReset: (family: string) => void | Promise<void>;
  /** A row drawn lifted, as while it is dragged (the gallery's dragging state). */
  lifted?: string;
}) {
  const byId = new Map(snapshot.sources.map((s) => [s.id, s]));
  const orders = snapshot.orders.filter((o) => o.entries.length >= 2 || o.saved);
  return (
    <div className="fx-sources" data-readonly={readOnly || undefined}>
      <p className="fx-sources__lede mute">
        The ways you pay, in the order they are used.
        <Tip label="When one reaches its limit, the next takes over and the thread says so. Private notebooks use only sources on this computer or your network.">
          <span className="fx-help" aria-label="About payment sources" role="img">
            <Icon name="info" size={13} />
          </span>
        </Tip>
      </p>
      {readOnly ? (
        <p className="fx-sources__away">NVX Ancile is not answering. These are the last figures it sent.</p>
      ) : null}
      {orders.length === 0 ? (
        <p className="fx-sources__empty mute">
          Only one way to pay is set up for each model. Add a key or a plan to choose an order.
        </p>
      ) : (
        orders.map((o) => (
          <FamilyOrder
            key={o.family}
            order={o}
            sources={byId}
            meters={snapshot.meters.filter((m) => m.family === o.family)}
            ladder={snapshot.ladder}
            readOnly={readOnly}
            onSave={onSave}
            onReset={onReset}
            {...(lifted && { lifted })}
          />
        ))
      )}
    </div>
  );
}

function FamilyOrder({
  order,
  sources,
  meters,
  ladder,
  readOnly,
  onSave,
  onReset,
  lifted,
}: {
  order: Order;
  sources: ReadonlyMap<string, FabricSource>;
  meters: SourceMeter[];
  ladder: FabricSnapshot['ladder'];
  readOnly: boolean;
  onSave: (next: PaymentOrder, previous: Order) => void | Promise<void>;
  onReset: (family: string) => void | Promise<void>;
  lifted?: string;
}) {
  const [entries, setEntries] = useState<OrderEntry[]>(order.entries);
  const entriesRef = useRef(entries);
  entriesRef.current = entries;
  const [said, setSaid] = useState('');
  const key = JSON.stringify(order);
  // Core's answer is the truth: a refetch or a failed save puts it back.
  // biome-ignore lint/correctness/useExhaustiveDependencies: key stands for the order
  useEffect(() => setEntries(order.entries), [key]);
  const head = useId();
  const name = (id: string) => sources.get(id)?.name ?? id;
  const allMetersOut = meters.length > 0 && meters.every((m) => m.state === 'at_limit');

  const commit = (next: Partial<PaymentOrder>) => {
    const full: PaymentOrder = {
      family: order.family,
      entries: next.entries ?? entriesRef.current,
      when_all_out: next.when_all_out ?? order.when_all_out,
    };
    if (
      JSON.stringify(full.entries) === JSON.stringify(order.entries) &&
      full.when_all_out === order.when_all_out
    )
      return;
    void onSave(full, order);
  };
  const move = (id: string, step: -1 | 1) => {
    const list = [...entriesRef.current];
    const i = list.findIndex((e) => e.source === id);
    const j = i + step;
    if (i < 0 || j < 0 || j >= list.length) return;
    [list[i], list[j]] = [list[j] as OrderEntry, list[i] as OrderEntry];
    setEntries(list);
    setSaid(`${name(id)} moved to position ${j + 1} of ${list.length}`);
    commit({ entries: list });
  };
  const change = (id: string, patch: Partial<OrderEntry>) => {
    const list = entriesRef.current.map((e) => (e.source === id ? { ...e, ...patch } : e));
    if (!list.some((e) => e.on)) {
      setSaid('At least one source must stay on');
      return;
    }
    setEntries(list);
    commit({ entries: list });
  };

  return (
    <section className="fx-family" aria-labelledby={head} data-all-out={allMetersOut || undefined}>
      <header className="fx-family__head">
        <h3 id={head} className="fx-family__name">
          {familyName(order.family)}
        </h3>
        {order.saved ? <span className="tag">Your order</span> : null}
        {order.saved && !readOnly ? (
          <Button type="button" variant="quiet" size="sm" onClick={() => void onReset(order.family)}>
            Reset to suggested
          </Button>
        ) : null}
      </header>
      <Reorder.Group
        as="ol"
        axis="y"
        values={entries.map((e) => e.source)}
        onReorder={(ids: string[]) => {
          const by = new Map(entriesRef.current.map((e) => [e.source, e]));
          setEntries(ids.map((id) => by.get(id) as OrderEntry));
        }}
        className="fx-list"
      >
        {entries.map((e, i) => (
          <SourceRow
            key={e.source}
            entry={e}
            index={i}
            count={entries.length}
            source={sources.get(e.source)}
            meter={meters.find((m) => m.source === e.source)}
            step={ladder.find((s) => s.source === e.source)}
            readOnly={readOnly}
            lifted={lifted === e.source}
            onDrop={() => commit({ entries: entriesRef.current })}
            onMove={(step) => move(e.source, step)}
            onChange={(patch) => change(e.source, patch)}
          />
        ))}
      </Reorder.Group>
      <label className="fx-family__out">
        <span>When all are at their limits</span>
        <Select
          size="sm"
          value={order.when_all_out}
          disabled={readOnly}
          onChange={(ev) => commit({ when_all_out: ev.target.value as AllOutChoice })}
        >
          {ALL_OUT_CHOICES.map((c) => (
            <option key={c} value={c}>
              {ALL_OUT_WORDS[c]}
            </option>
          ))}
        </Select>
      </label>
      <p className="sr-only" aria-live="polite">
        {said}
      </p>
    </section>
  );
}

function SourceRow({
  entry,
  index,
  count,
  source,
  meter,
  step,
  readOnly,
  lifted,
  onDrop,
  onMove,
  onChange,
}: {
  entry: OrderEntry;
  index: number;
  count: number;
  source: FabricSource | undefined;
  meter: SourceMeter | undefined;
  step: FabricSnapshot['ladder'][number] | undefined;
  readOnly: boolean;
  lifted: boolean;
  onDrop: () => void;
  onMove: (step: -1 | 1) => void;
  onChange: (patch: Partial<OrderEntry>) => void;
}) {
  const controls = useDragControls();
  const [dragging, setDragging] = useState(false);
  const name = source?.name ?? entry.source;
  const ready = source?.health === 'ready';
  const note = !source ? 'Not set up any more' : !ready ? (source.reason ?? 'Not ready') : null;
  return (
    <Reorder.Item
      as="li"
      value={entry.source}
      dragListener={false}
      dragControls={controls}
      onDragStart={() => setDragging(true)}
      onDragEnd={() => {
        setDragging(false);
        onDrop();
      }}
      className="fx-row"
      data-dragging={dragging || lifted || undefined}
      data-off={!entry.on || undefined}
      data-state={meter?.state}
      data-health={source?.health}
    >
      <button
        type="button"
        className="fx-row__grip"
        aria-label={`Move ${name}, position ${index + 1} of ${count}. Alt+Up or Alt+Down moves it`}
        disabled={readOnly}
        onPointerDown={(e) => {
          if (!readOnly) controls.start(e);
        }}
        onKeyDown={(e) => {
          if (!e.altKey) return;
          if (e.key === 'ArrowUp' && index > 0) {
            e.preventDefault();
            onMove(-1);
          } else if (e.key === 'ArrowDown' && index < count - 1) {
            e.preventDefault();
            onMove(1);
          }
        }}
      >
        <Icon name="grip" size={14} />
      </button>
      <span className="fx-row__num" data-num>
        {index + 1}
      </span>
      <span className="fx-row__name">
        <span className="fx-row__title" title={name}>
          {name}
        </span>
        <span className="fx-row__kind mute">
          {note ?? (source ? BILLING_WORDS[source.billing_class] : '')}
          {step ? ` · out until ${step.returns_at ? clockWords(step.returns_at) : 'its next report'}` : ''}
        </span>
      </span>
      <MeterCell meter={meter} />
      <LimitPicker
        source={source}
        limit={entry.limit}
        disabled={readOnly}
        onChange={(limit) => onChange({ limit })}
      />
      <Switch
        checked={entry.on}
        label={`Use ${name}`}
        disabled={readOnly}
        onChange={(on) => onChange({ on })}
      />
    </Reorder.Item>
  );
}

function MeterCell({ meter }: { meter: SourceMeter | undefined }) {
  if (!meter || meter.state === 'no_limit') return <span className="fx-row__meter mute">No limit</span>;
  const pct = meter.used === null ? null : Math.min(100, meter.used * 100);
  const age = meter.read_at ? Date.now() - Date.parse(meter.read_at) : Number.NaN;
  const why = [
    READING_WORDS[meter.from],
    // A plan's report comes after its answers, so the figure can lag your use.
    Number.isFinite(age) && age > 60_000
      ? `Reported ${Math.round(age / 60_000)} min ago, so it may lag`
      : null,
    meter.stale ? 'The figure is older than its reset' : null,
    meter.may_be_lower ? 'Use outside NVX Ancile is not seen, so the room left may be lower' : null,
  ]
    .filter(Boolean)
    .join('. ');
  return (
    <Tip label={why || meter.words}>
      <span className="fx-row__meter" data-stale={meter.stale || meter.state === 'no_reading' || undefined}>
        <Meter percent={pct} tone={meterTone(meter)} label={meter.words} />
        <span className="fx-row__words">
          {meter.state === 'at_limit' ? `At your limit: ${meter.words}` : meter.words}
        </span>
      </span>
    </Tip>
  );
}

type LimitKind = SourceLimit['kind'];

function LimitPicker({
  source,
  limit,
  disabled,
  onChange,
}: {
  source: FabricSource | undefined;
  limit: SourceLimit;
  disabled: boolean;
  onChange: (l: SourceLimit) => void;
}) {
  const windows = [...new Set((source?.quotas ?? []).map((q) => q.window))].filter(
    (w): w is 'session' | 'week' | 'week_model' | 'cycle' | 'day' =>
      w === 'session' || w === 'week' || w === 'week_model' || w === 'cycle' || w === 'day',
  );
  const [amount, setAmount] = useState(
    limit.kind === 'none' ? '' : String(limit.kind === 'percent' ? limit.percent : limit.usd),
  );
  // biome-ignore lint/correctness/useExhaustiveDependencies: the saved limit resets the field
  useEffect(
    () =>
      setAmount(limit.kind === 'none' ? '' : String(limit.kind === 'percent' ? limit.percent : limit.usd)),
    [JSON.stringify(limit)],
  );
  const label = `Limit for ${source?.name ?? 'this source'}`;
  const setKind = (k: LimitKind) => {
    if (k === 'none') onChange({ kind: 'none' });
    else if (k === 'percent') onChange({ kind: 'percent', window: windows[0] ?? 'week', percent: 80 });
    else onChange({ kind: 'usd', per: source?.kind === 'credit' ? 'cycle' : 'month', usd: 20 });
  };
  const commitAmount = () => {
    const n = Number(amount);
    if (limit.kind === 'percent' && Number.isInteger(n) && n >= 1 && n <= 100)
      onChange({ ...limit, percent: n });
    else if (limit.kind === 'usd' && n > 0 && n <= 100_000)
      onChange({ ...limit, usd: Math.round(n * 100) / 100 });
    else setAmount(limit.kind === 'none' ? '' : String(limit.kind === 'percent' ? limit.percent : limit.usd));
  };
  return (
    <span className="fx-limit" role="group" aria-label={label}>
      <Select
        size="sm"
        aria-label={`${label}: kind`}
        value={limit.kind}
        disabled={disabled}
        onChange={(e) => setKind(e.target.value as LimitKind)}
      >
        <option value="none">No limit</option>
        {windows.length ? <option value="percent">Share of a limit</option> : null}
        <option value="usd">Dollars</option>
      </Select>
      {limit.kind === 'none' ? null : (
        <>
          <Input
            size="sm"
            className="fx-limit__amount"
            inputMode="decimal"
            aria-label={limit.kind === 'percent' ? `${label}: percent` : `${label}: dollars`}
            value={amount}
            disabled={disabled}
            onChange={(e) => setAmount(e.target.value)}
            onBlur={commitAmount}
            onKeyDown={(e) => {
              if (e.key === 'Enter') commitAmount();
            }}
          />
          <span className="fx-limit__unit mute">{limit.kind === 'percent' ? '%' : '$'}</span>
          {limit.kind === 'percent' ? (
            <Select
              size="sm"
              aria-label={`${label}: window`}
              value={limit.window}
              disabled={disabled}
              onChange={(e) => onChange({ ...limit, window: e.target.value as typeof limit.window })}
            >
              {windows.map((w) => (
                <option key={w} value={w}>
                  {WINDOW_LABEL[w]}
                </option>
              ))}
            </Select>
          ) : (
            <Select
              size="sm"
              aria-label={`${label}: period`}
              value={limit.per}
              disabled={disabled}
              onChange={(e) => onChange({ ...limit, per: e.target.value as typeof limit.per })}
            >
              <option value="day">a day</option>
              <option value="month">a month</option>
              <option value="cycle">a cycle</option>
            </Select>
          )}
        </>
      )}
      <span className="sr-only">{limitWords(limit)}</span>
    </span>
  );
}

const WINDOW_LABEL: Record<string, string> = {
  session: 'of the 5-hour limit',
  week: 'of the weekly limit',
  week_model: 'of a model’s weekly limit',
  cycle: 'of the cycle',
  day: 'of the day',
};
