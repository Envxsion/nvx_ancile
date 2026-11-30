/**
 * ------------------------------------------------------------------
 *  Title    |  Settings › Models › Spend and limits › Free models
 *  Ref      |  FR1 · settings registry models.free · contracts/free.ts
 *           |  · spec FR1
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Every free offer in one quiet list: its name and
 *           |  provider, what it allows, how its provider treats what
 *           |  you send (a badge), since when, and whether it may be
 *           |  used (usable, paused, quarantined), with the reason on
 *           |  hover. A paused offer, whose terms got worse, waits for
 *           |  you with one button.
 *  How      |  FreeModelsView draws plain data (the gallery draws it
 *           |  with fixtures); FreeModels fetches GET /free/offers and
 *           |  writes POST /free/check, PUT /free/settings and POST
 *           |  /free/look. Offers waiting for a second source, and
 *           |  those no longer listed, sit behind one line until asked.
 *  Note     |  Quiet by default (QU1): the lede is one line, limits,
 *           |  windows, dates and links open under a row on request,
 *           |  and the only always-visible words beside a name are its
 *           |  terms badge and, when it is not usable, why. No violet
 *           |  (the one primary button is the paused offer's) and no
 *           |  gold. Its own chunk (settings/panels/free.tsx).
 * ------------------------------------------------------------------
 */

import { Button, Switch } from '@nvx/aperture';
import {
  FREE_MARK_BADGE,
  FREE_MARK_WORDS,
  type FreeCatalogueReport,
  type FreeOffer,
  type FreeOfferView,
  TERMS_LONG,
  TERMS_WORDS,
} from '@nvx/contracts';
import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import { clockWords } from '../fabric/api';
import { ApiCallError } from '../lib/api';
import { Block } from '../routes/settings/rows';
import { Skeleton, Tip } from '../ui/primitives';
import {
  checkedWords,
  checkFreeNow,
  dayWords,
  endWords,
  isFront,
  limitsWords,
  lookAtOffer,
  STATUS_WORDS,
  setFreeCheck,
  useFree,
  windowWords,
} from './api';
import '../styles/free.css';

export interface FreeModelsViewProps {
  state: 'loading' | 'ready' | 'error' | 'offline';
  data?: FreeCatalogueReport;
  busy?: boolean;
  /** The words of a refusal from Core, shown under the list. */
  problem?: string;
  /** The offers waiting for a second source, and those no longer listed, start shown (the gallery draws it). */
  showOthers?: boolean;
  /** One row starts open on its details (the gallery draws it). */
  openId?: string;
  /** A fixed "now" for dates, so a story never changes with the day. */
  now?: number;
  onCheck?: () => void;
  onSetCheck?: (on: boolean) => void;
  onLook?: (id: string) => void;
  onRetry?: () => void;
}

const SOURCE_WORDS: Record<FreeOffer['claims'][number]['source'], string> = {
  openrouter: 'OpenRouter’s own list',
  models_dev: 'models.dev',
  provider_table: 'the provider’s own page',
  local: 'this computer',
  plan: 'your plan',
};

export function FreeModelsView(p: FreeModelsViewProps) {
  const [others, setOthers] = useState(!!p.showOthers);
  const [open, setOpen] = useState<string | null>(p.openId ?? null);
  const title = 'Free models';
  if (p.state === 'loading')
    return (
      <Block title={title}>
        <div className="setting" data-stack>
          <Skeleton />
        </div>
      </Block>
    );
  if (p.state !== 'ready' || !p.data)
    return (
      <Block title={title}>
        <div className="setting" data-stack>
          <p className="setting__desc" role="alert">
            {p.state === 'offline'
              ? 'NVX Ancile’s Core did not answer, so the free models cannot be shown. Start it, then try again.'
              : 'The free models could not be loaded. Try again.'}
          </p>
          <Button type="button" size="sm" onClick={p.onRetry}>
            Try again
          </Button>
        </div>
      </Block>
    );
  const d = p.data;
  const front = d.offers.filter(isFront);
  const rest = d.offers.filter((o) => !isFront(o));
  // The fold says how many of each kind it holds, and only the kinds there are.
  const foldWords = [
    [rest.filter((o) => o.status === 'unconfirmed').length, 'waiting for a second source'],
    [rest.filter((o) => o.status === 'gone').length, 'no longer listed'],
  ]
    .filter(([n]) => n)
    .map(([n, words]) => `${n} ${words}`)
    .join(', ');
  const failed = d.check.sources.filter((s) => !s.ok);
  const counts = (['usable', 'paused', 'quarantined'] as const)
    .filter((k) => d.counts[k] > 0)
    .map((k) => `${d.counts[k]} ${STATUS_WORDS[k].toLowerCase()}`);
  const sinceNow = p.now ?? Date.now();
  return (
    <div className="free-panel">
      <Block title={title} lede="What is free right now, for how long and on what terms. Checked once a day.">
        <div className="free__bar">
          <span className="setting__desc" data-text="meta">
            {counts.length ? `${counts.join(', ')}. ` : ''}
            {checkedWords(d.check.checked_at)}.
          </span>
          <Tip label="Reads OpenRouter's public list and models.dev once a day. It sends this computer's address to both, and nothing about you.">
            <span className="free__switch">
              <label className="setting__desc" htmlFor="free-daily">
                Check every day
              </label>
              <Switch
                id="free-daily"
                label="Check the free models every day"
                checked={d.settings.check}
                disabled={p.busy}
                onChange={(on) => p.onSetCheck?.(on)}
              />
            </span>
          </Tip>
          <Button type="button" size="sm" disabled={p.busy || !d.settings.check} onClick={p.onCheck}>
            Check now
          </Button>
        </div>
        {failed.length ? (
          <p className="setting__desc" role="status">
            {failed.map((s) => `${s.error_title ?? 'A list could not be read'}.`).join(' ')} The offers stay
            as they were, and NVX Ancile asks again{' '}
            {d.check.next_at ? `at ${clockWords(d.check.next_at)}` : 'later'}.
          </p>
        ) : null}
        {d.offers.length === 0 ? (
          <div className="setting" data-stack>
            <p className="setting__desc">
              {d.settings.check
                ? 'Nothing is listed yet. The first check runs a minute after NVX Ancile starts, or press Check now.'
                : 'The daily check is off, so nothing is listed. Turn it on to read the free offers.'}
            </p>
          </div>
        ) : (
          <ul className="free__list" aria-label="Free models">
            {front.map((o) => (
              <OfferRow
                key={o.id}
                o={o}
                busy={!!p.busy}
                open={open === o.id}
                now={sinceNow}
                onToggle={() => setOpen(open === o.id ? null : o.id)}
                onLook={() => p.onLook?.(o.id)}
              />
            ))}
          </ul>
        )}
        {rest.length ? (
          <>
            <button
              type="button"
              className="free__others"
              aria-expanded={others}
              onClick={() => setOthers(!others)}
            >
              {others ? 'Hide the others' : `Show the other ${rest.length}`}
              <span className="setting__desc"> ({foldWords})</span>
            </button>
            {others ? (
              <ul className="free__list" aria-label="Other free models">
                {rest.map((o) => (
                  <OfferRow
                    key={o.id}
                    o={o}
                    busy={!!p.busy}
                    open={open === o.id}
                    now={sinceNow}
                    onToggle={() => setOpen(open === o.id ? null : o.id)}
                    onLook={() => p.onLook?.(o.id)}
                  />
                ))}
              </ul>
            ) : null}
          </>
        ) : null}
        {p.problem ? (
          <p className="setting__desc" role="alert">
            {p.problem}
          </p>
        ) : null}
        <p className="setting__desc free__sources" data-text="meta">
          Read from{' '}
          {d.credits.map((c, i) => (
            <span key={c.url}>
              {i ? ', ' : ''}
              <a href={c.url} target="_blank" rel="noreferrer">
                {c.name}
              </a>
            </span>
          ))}
          , and each provider&rsquo;s own pages (linked under Details). A private notebook only uses models on
          this computer.
        </p>
      </Block>
    </div>
  );
}

function OfferRow({
  o,
  busy,
  open,
  now,
  onToggle,
  onLook,
}: {
  o: FreeOfferView;
  busy: boolean;
  open: boolean;
  now: number;
  onToggle: () => void;
  onLook: () => void;
}) {
  const meta = [
    limitsWords(o.limits) ?? 'Limits not stated',
    windowWords(o.context_window),
    `Since ${dayWords(o.first_seen, now)}`,
    endWords(o.end),
  ].filter(Boolean);
  const termsTip = `${TERMS_LONG[o.data_terms]}${o.terms_note ? ` ${o.terms_note}` : ''}`;
  return (
    <li className="free__row" data-status={o.status} data-kind={o.kind}>
      <div className="free__head">
        <span className="free__name">{o.name}</span>
        <span className="free__provider" data-text="meta">
          {o.provider_name}
        </span>
        {o.stealth ? (
          <Tip label="A model with no named owner. It is never used for a private notebook.">
            <span className="free__tag" data-text="badge">
              No named owner
            </span>
          </Tip>
        ) : null}
        {o.status !== 'usable' ? (
          <Tip label={o.status_reason}>
            <span className="free__status" data-text="badge" data-status={o.status}>
              {STATUS_WORDS[o.status]}
            </span>
          </Tip>
        ) : null}
        {/* FR1b: it stopped answering during a request; routing leaves it out until the next check. */}
        {o.status === 'usable' && o.marked ? (
          <Tip label={FREE_MARK_WORDS[o.marked.why]}>
            <span className="free__status" data-text="badge" data-status="marked" data-mark={o.marked.why}>
              {FREE_MARK_BADGE[o.marked.why]}
            </span>
          </Tip>
        ) : null}
        <Tip label={termsTip}>
          <span className="free__terms" data-text="badge" data-terms={o.data_terms}>
            {TERMS_WORDS[o.data_terms]}
          </span>
        </Tip>
      </div>
      <p className="free__meta" data-text="meta">
        {meta.join(' · ')}
      </p>
      {o.status === 'paused' ? (
        <div className="free__ask">
          <p className="setting__desc">{o.status_reason}</p>
          <Button type="button" size="sm" variant="primary" disabled={busy} onClick={onLook}>
            Use it again
          </Button>
        </div>
      ) : null}
      <button type="button" className="free__more" aria-expanded={open} onClick={onToggle}>
        {open ? 'Hide details' : 'Details'}
        <span className="free__more-name"> for {o.name}</span>
      </button>
      {open ? <Details o={o} now={now} /> : null}
    </li>
  );
}

function Details({ o, now }: { o: FreeOfferView; now: number }) {
  const rows: [string, React.ReactNode][] = [];
  if (o.limits.note) rows.push(['Limits', o.limits.note]);
  rows.push([
    'What the provider does with it',
    <span key="t">
      {TERMS_LONG[o.data_terms]} {o.terms_note ?? ''}{' '}
      {o.terms_source ? (
        <a href={o.terms_source} target="_blank" rel="noreferrer">
          Terms page
        </a>
      ) : null}
      {o.terms_read ? ` (read ${dayWords(o.terms_read, now)})` : ''}
    </span>,
  ]);
  if (o.source_url)
    rows.push([
      'Where it is stated',
      <span key="s">
        <a href={o.source_url} target="_blank" rel="noreferrer">
          Offer page
        </a>
        {o.source_read ? ` (read ${dayWords(o.source_read, now)})` : ''}
      </span>,
    ]);
  rows.push(['Listed by', o.claims.map((c) => SOURCE_WORDS[c.source]).join(', ')]);
  rows.push(['First seen', dayWords(o.first_seen, now)]);
  rows.push(['Last seen', dayWords(o.last_seen, now)]);
  const end = endWords(o.end);
  if (end) rows.push(['End', end]);
  rows.push([
    'Your own score',
    o.own_score === null ? 'Not scored yet' : `${Math.round(o.own_score * 100)} out of 100`,
  ]);
  rows.push([`Why it is ${STATUS_WORDS[o.status].toLowerCase()}`, o.status_reason]);
  return (
    <dl className="free__details">
      {rows.map(([k, v]) => (
        <div key={k} className="free__detail">
          <dt data-text="meta">{k}</dt>
          <dd>{v}</dd>
        </div>
      ))}
    </dl>
  );
}

/** The connected panel: Core's answer, and the four things a person can do. */
export function FreeModels() {
  const q = useFree();
  const act = useMutation({
    mutationFn: async (f: () => Promise<unknown>) => f(),
  });
  const offline = q.isError && /fetch|network|offline|reach/i.test(String((q.error as Error)?.message ?? ''));
  const problem =
    act.error instanceof ApiCallError
      ? `${act.error.body.error.title}. ${act.error.body.error.hint}`
      : act.error
        ? 'That did not work. Try again.'
        : undefined;
  return (
    <FreeModelsView
      state={q.isPending ? 'loading' : q.data ? 'ready' : offline ? 'offline' : 'error'}
      {...(q.data && { data: q.data })}
      busy={act.isPending}
      {...(problem && { problem })}
      onCheck={() => act.mutate(checkFreeNow)}
      onSetCheck={(on) => act.mutate(() => setFreeCheck(on))}
      onLook={(id) => act.mutate(() => lookAtOffer(id))}
      onRetry={() => void q.refetch()}
    />
  );
}
