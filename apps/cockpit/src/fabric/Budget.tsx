/**
 * ------------------------------------------------------------------
 *  Title    |  Settings › Models › Spend and limits › Caps and allowances
 *  Ref      |  BG1 · settings registry models.budget · contracts/
 *           |  budget.ts · spec BG1
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Every free allowance and every spend cap in one place,
 *           |  each against its use. You set where Ancile moves on
 *           |  before a free allowance runs out, and the most a
 *           |  provider, a route or a model may cost in a day or a
 *           |  month, with what happens at the cap: switch, ask or
 *           |  stop. An ask waiting on you is a card here with three
 *           |  buttons.
 *  How      |  BudgetView draws everything from plain data (the
 *           |  gallery draws it with fixtures); Budget fetches GET
 *           |  /budget and writes PUT /budget and POST /budget/allow.
 *           |  The switches of the last day are listed only when there
 *           |  were some.
 *  Note     |  Quiet by default (QU1): the lede is one line, the
 *           |  reset rule and "may be lower" sit in a tooltip, the
 *           |  add-a-cap form is closed until asked. No violet and no
 *           |  gold: a meter is neutral, then warn, then fail. Its own
 *           |  chunk (settings/panels/budget.tsx). Per-notebook caps
 *           |  are Pro: TODO(phase-6): Pro seam.
 * ------------------------------------------------------------------
 */

import { Button, Input, Select } from '@nvx/aperture';
import {
  type AllowanceView,
  type AllowCapRequest,
  type BudgetStatus,
  type CapAction,
  type CapMeter,
  type CapPeriod,
  type CapScope,
  capWords,
  type SpendCap,
} from '@nvx/contracts';
import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import { ApiCallError } from '../lib/api';
import { Block } from '../routes/settings/rows';
import { Skeleton, Tip } from '../ui/primitives';
import { Meter } from '../usage/Meter';
import { clockWords } from './api';
import {
  ACTION_WORDS,
  ALLOWANCE_WORDS,
  allowanceTone,
  answerAsk,
  capTone,
  newCapId,
  SCOPE_WORDS,
  saveBudget,
  useBudget,
} from './budgetApi';
import '../styles/budget.css';

export interface BudgetViewProps {
  state: 'loading' | 'ready' | 'error' | 'offline';
  data?: BudgetStatus;
  /** The words of a refusal from Core, shown under the caps. */
  problem?: string;
  busy?: boolean;
  /** The form for a new cap starts open (the gallery draws it). */
  adding?: boolean;
  onSave?: (next: { caps?: SpendCap[]; margins?: Record<string, number> }) => void;
  onAnswer?: (a: AllowCapRequest) => void;
  onRetry?: () => void;
}

const number = (n: number) => n.toLocaleString('en-GB');
const money = (n: number) => `$${n.toFixed(2)}`;

export function BudgetView(p: BudgetViewProps) {
  if (p.state === 'loading')
    return (
      <Block title="Caps and free allowances">
        <div className="setting" data-stack>
          <Skeleton />
        </div>
      </Block>
    );
  if (p.state !== 'ready' || !p.data)
    return (
      <Block title="Caps and free allowances">
        <div className="setting" data-stack>
          <p className="setting__desc" role="alert">
            {p.state === 'offline'
              ? "NVX Ancile's Core did not answer, so your caps cannot be shown. Start it, then try again."
              : 'Your caps could not be loaded. Try again.'}
          </p>
          <Button type="button" size="sm" onClick={p.onRetry}>
            Try again
          </Button>
        </div>
      </Block>
    );
  const d = p.data;
  const save = (next: { caps?: SpendCap[]; margins?: Record<string, number> }) => p.onSave?.(next);
  return (
    <div className="budget-panel">
      {d.asks.length > 0 ? (
        <Block title="Waiting on you">
          <ul className="budget__asks" aria-label="Caps waiting on you">
            {d.asks.map((a) => (
              <li key={a.cap_id} className="budget__ask" data-ask>
                <p>
                  <span className="budget__name">{a.model} is held.</span> {a.words}.
                </p>
                <div className="budget__buttons">
                  <Button
                    type="button"
                    size="sm"
                    variant="primary"
                    disabled={p.busy}
                    onClick={() => p.onAnswer?.({ cap_id: a.cap_id, for: 'turn' })}
                  >
                    Allow one more turn
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    disabled={p.busy}
                    onClick={() => p.onAnswer?.({ cap_id: a.cap_id, for: 'period' })}
                  >
                    Allow until it resets
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    disabled={p.busy}
                    onClick={() => p.onAnswer?.({ cap_id: a.cap_id, for: 'keep' })}
                  >
                    Keep the cap
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        </Block>
      ) : null}

      <Block
        title="Free allowances"
        lede="NVX Ancile moves to the next route a little before a free allowance runs out, so nothing is billed."
      >
        {d.allowances.length === 0 ? (
          <div className="setting" data-stack>
            <p className="setting__desc">
              No free allowance is counted yet. Add a Cloudflare token in Settings, Models, Accounts and keys,
              and its daily neurons show here.
            </p>
          </div>
        ) : (
          <ul className="budget__list" aria-label="Free allowances">
            {d.allowances.map((a) => (
              <AllowanceRow
                key={a.id}
                a={a}
                busy={!!p.busy}
                onMargin={(ceiling) => save({ margins: { ...d.settings.margins, [a.id]: ceiling } })}
              />
            ))}
          </ul>
        )}
      </Block>

      <Block
        title="Spend caps"
        lede="The most a provider, a route or a model may cost, and what happens at it."
      >
        {d.caps.length === 0 && d.decision_caps.length === 0 ? (
          <div className="setting" data-stack>
            <p className="setting__desc">
              No cap is set. Add one to keep a provider, route or model inside a budget.
            </p>
          </div>
        ) : (
          <ul className="budget__list" aria-label="Spend caps">
            {d.caps.map((c) => (
              <CapRow
                key={c.cap.id}
                c={c}
                busy={!!p.busy}
                onAction={(at_cap) =>
                  save({ caps: d.settings.caps.map((x) => (x.id === c.cap.id ? { ...x, at_cap } : x)) })
                }
                onRemove={() => save({ caps: d.settings.caps.filter((x) => x.id !== c.cap.id) })}
              />
            ))}
            {d.decision_caps.map((c) => (
              <li key={`${c.scope}:${c.key}`} className="budget__row" data-readonly>
                <span className="budget__name">
                  {capWords({ per: 'day', usd: c.usd_per_day, key: c.key })}
                </span>
                <span className="setting__desc">
                  Kept by the helper models. Change it in Settings, Models, Helper models.
                </span>
              </li>
            ))}
          </ul>
        )}
        <AddCap
          busy={!!p.busy}
          open={!!p.adding}
          onAdd={(cap) => save({ caps: [...d.settings.caps, cap] })}
        />
        {p.problem ? (
          <p className="setting__desc" role="alert">
            {p.problem}
          </p>
        ) : null}
      </Block>

      {d.switches.length > 0 ? (
        <Block title="Moved in the last day">
          <ul className="budget__list" aria-label="Moves for money">
            {d.switches.map((s) => (
              <li key={`${s.at}:${s.words}`} className="budget__row">
                <span>{s.words}</span>
                <span className="setting__desc" data-text="meta">
                  {clockWords(s.at)}
                </span>
              </li>
            ))}
          </ul>
        </Block>
      ) : null}
    </div>
  );
}

function AllowanceRow({
  a,
  busy,
  onMargin,
}: {
  a: AllowanceView;
  busy: boolean;
  onMargin: (ceiling: number) => void;
}) {
  const [draft, setDraft] = useState(String(a.ceiling));
  const pct = a.limit > 0 ? (a.used / a.limit) * 100 : null;
  const why = [
    `Resets at ${a.reset_rule}, next at ${clockWords(a.resets_at)}`,
    a.from === 'provider_report'
      ? "The figure is the provider's own report"
      : "The figure is NVX Ancile's count",
    a.may_be_lower ? 'Use outside NVX Ancile is not seen, so the room left may be lower' : null,
  ]
    .filter(Boolean)
    .join('. ');
  const next = Number(draft);
  const valid = Number.isFinite(next) && next >= 0 && next <= a.limit;
  return (
    <li className="budget__row" data-state={a.state}>
      <span className="budget__name">{a.label}</span>
      <Tip label={why}>
        <span className="budget__meter">
          <Meter
            percent={pct}
            tone={allowanceTone(a.state)}
            label={`${number(a.used)} of ${number(a.limit)} ${a.unit}`}
          />
          <span className="budget__words">
            {number(a.used)} of {number(a.limit)} {a.unit} today
          </span>
        </span>
      </Tip>
      <span className="setting__desc">{ALLOWANCE_WORDS[a.state]}</span>
      <span className="budget__margin">
        <label className="setting__desc" htmlFor={`margin-${a.id}`}>
          Move on at
        </label>
        <Input
          id={`margin-${a.id}`}
          size="sm"
          type="number"
          min={0}
          max={a.limit}
          value={draft}
          invalid={!valid}
          disabled={busy}
          onChange={(e) => setDraft(e.target.value)}
        />
        <Button
          type="button"
          size="sm"
          disabled={busy || !valid || next === a.ceiling}
          onClick={() => onMargin(next)}
        >
          Save
        </Button>
      </span>
    </li>
  );
}

function CapRow({
  c,
  busy,
  onAction,
  onRemove,
}: {
  c: CapMeter;
  busy: boolean;
  onAction: (a: CapAction) => void;
  onRemove: () => void;
}) {
  const pct = Math.min(100, c.share * 100);
  return (
    <li className="budget__row" data-state={c.state}>
      <span className="budget__name">
        {SCOPE_WORDS[c.cap.scope]}: {capWords(c.cap)}
      </span>
      <Tip
        label={`Counted from NVX Ancile's receipts, so use elsewhere is not seen. Starts again at ${clockWords(c.resets_at)}.`}
      >
        <span className="budget__meter">
          <Meter percent={pct} tone={capTone(c.state)} label={c.words} />
          <span className="budget__words">{c.state === 'at' ? `At the cap: ${c.words}` : c.words}</span>
        </span>
      </Tip>
      {c.allowed_until ? (
        <span className="setting__desc">Allowed past the cap until {clockWords(c.allowed_until)}.</span>
      ) : null}
      <span className="budget__margin">
        <Select
          size="sm"
          aria-label={`At the cap for ${c.cap.key}`}
          value={c.cap.at_cap}
          disabled={busy}
          onChange={(e) => onAction(e.target.value as CapAction)}
        >
          {(Object.keys(ACTION_WORDS) as CapAction[]).map((k) => (
            <option key={k} value={k}>
              {ACTION_WORDS[k].name}: {ACTION_WORDS[k].line}
            </option>
          ))}
        </Select>
        <Button type="button" size="sm" variant="secondary" disabled={busy} onClick={onRemove}>
          Remove cap
        </Button>
      </span>
    </li>
  );
}

function AddCap({ busy, open, onAdd }: { busy: boolean; open: boolean; onAdd: (c: SpendCap) => void }) {
  const [shown, setShown] = useState(open);
  const [scope, setScope] = useState<CapScope>('provider');
  const [key, setKey] = useState('');
  const [per, setPer] = useState<CapPeriod>('day');
  const [usd, setUsd] = useState('');
  const [at, setAt] = useState<CapAction>('switch');
  if (!shown)
    return (
      <div className="setting">
        <Button type="button" size="sm" onClick={() => setShown(true)}>
          Add a cap
        </Button>
      </div>
    );
  const amount = Number(usd);
  const valid = key.trim().length > 0 && Number.isFinite(amount) && amount > 0;
  return (
    <form
      className="setting budget__form"
      aria-label="Add a cap"
      onSubmit={(e) => {
        e.preventDefault();
        if (!valid) return;
        onAdd({ id: newCapId(scope, key.trim(), per), scope, key: key.trim(), per, usd: amount, at_cap: at });
        setKey('');
        setUsd('');
        setShown(false);
      }}
    >
      <Select
        size="sm"
        aria-label="What the cap is on"
        value={scope}
        onChange={(e) => setScope(e.target.value as CapScope)}
      >
        {(Object.keys(SCOPE_WORDS) as CapScope[]).map((k) => (
          <option key={k} value={k}>
            {SCOPE_WORDS[k]}
          </option>
        ))}
      </Select>
      <Input
        size="sm"
        aria-label={
          scope === 'provider'
            ? 'Provider id, such as openai'
            : scope === 'route'
              ? 'Route, such as key.openai'
              : 'Model id'
        }
        placeholder={scope === 'provider' ? 'openai' : scope === 'route' ? 'key.openai' : 'openai/gpt-5.5'}
        value={key}
        onChange={(e) => setKey(e.target.value)}
      />
      <Input
        size="sm"
        type="number"
        min={0}
        step="any"
        aria-label="Most to spend, in dollars"
        placeholder="Dollars"
        value={usd}
        onChange={(e) => setUsd(e.target.value)}
      />
      <Select size="sm" aria-label="Per" value={per} onChange={(e) => setPer(e.target.value as CapPeriod)}>
        <option value="day">a day</option>
        <option value="month">a month</option>
      </Select>
      <Select
        size="sm"
        aria-label="At the cap"
        value={at}
        onChange={(e) => setAt(e.target.value as CapAction)}
      >
        {(Object.keys(ACTION_WORDS) as CapAction[]).map((k) => (
          <option key={k} value={k}>
            {ACTION_WORDS[k].name}
          </option>
        ))}
      </Select>
      <Button type="submit" size="sm" variant="primary" disabled={busy || !valid}>
        Add cap {valid ? `of ${money(amount)}` : ''}
      </Button>
    </form>
  );
}

/** Settings › Models › Spend and limits › Caps and free allowances. */
export function Budget() {
  const q = useBudget();
  const m = useMutation({
    mutationFn: (
      v: { kind: 'save'; req: Parameters<typeof saveBudget>[0] } | { kind: 'answer'; req: AllowCapRequest },
    ) => (v.kind === 'save' ? saveBudget(v.req) : answerAsk(v.req)),
  });
  const offline = q.isError && /fetch|network|offline|reach/i.test(String((q.error as Error)?.message ?? ''));
  const problem =
    m.error instanceof ApiCallError ? `${m.error.body.error.title}. ${m.error.body.error.hint}` : undefined;
  return (
    <BudgetView
      state={q.isPending ? 'loading' : q.data ? 'ready' : offline ? 'offline' : 'error'}
      {...(q.data && { data: q.data })}
      {...(problem && { problem })}
      busy={m.isPending}
      onSave={(req) => m.mutate({ kind: 'save', req })}
      onAnswer={(req) => m.mutate({ kind: 'answer', req })}
      onRetry={() => q.refetch()}
    />
  );
}
