/**
 * ------------------------------------------------------------------
 *  Title    |  Plan cards (Settings › Models › Accounts and plans)
 *  Ref      |  roadmap PV2 (PV2a) · spec PV2a §2, §3 · UR3 plans.cards
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  One card per plan you might pay for: its maker's own
 *           |  terms line with the link and the day it was checked,
 *           |  where it stands, its one line (the tightest figure, or
 *           |  what to do), and one action at a time: Confirm and
 *           |  connect, Use anyway, or Sign in.
 *  How      |  PlanCardView is pure (the gallery draws it from
 *           |  fixtures); PlansGroup reads GET /plans and the engine
 *           |  cards. Sign in opens the maker's own sign-in in the
 *           |  terminal through the engine (EH1b), never one of ours.
 *  Note     |  Quiet by default (QU1): at rest a card shows its name,
 *           |  state word, one line and one action. The terms quote,
 *           |  published limits, peak hours and what NVX Ancile keeps
 *           |  to sit behind "Terms and limits", except while the card
 *           |  asks you to confirm, where the quote is the point. A
 *           |  figure that is NVX Ancile's own count says so on hover.
 *           |  TODO(phase-6): Pro seam.
 * ------------------------------------------------------------------
 */

import { Button } from '@nvx/aperture';
import { PLAN_VERDICT_WORDS, type PlanCard } from '@nvx/contracts';
import { useContext, useId, useState } from 'react';
import { signInToEngine } from '../engines/cards';
import { dayWords } from '../engines/EngineCards';
import { LoadFailed } from '../ops/common';
import { Block, matches, SearchContext } from '../routes/settings/rows';
import { Icon } from '../ui/Icon';
import { Skeleton } from '../ui/primitives';
import { confirmPlan, keepsWords, PLAN_STATE_WORDS, readingWords, usePlans } from './plans';
import '../styles/plan-cards.css';

const KEYWORDS =
  'plans subscription kimi qwen chatgpt codex copilot cursor gemini glm z.ai minimax claude terms allowance one at a time interactive';

export const PLANS_LEDE =
  'Each plan is used only through its maker’s own tool, and only after you read its terms here.';

export interface PlanCardActions {
  onConfirm: () => void;
  onSignIn: () => void;
  onCheck: () => void;
}

/** The maker's words, their page and the day they were checked. */
function Quote({ card }: { card: PlanCard }) {
  const p = card.plan;
  const checked = dayWords(p.checked_on);
  return p.words ? (
    <blockquote className="plan-card__quote">
      “{p.words}”
      {p.source_url ? (
        <cite>
          <a href={p.source_url} target="_blank" rel="noreferrer">
            {p.maker}’s page
          </a>
          {checked ? `, checked ${checked}` : null}
        </cite>
      ) : null}
    </blockquote>
  ) : (
    <p className="mute">{p.maker} says nothing we found about other apps.</p>
  );
}

/** Asking before a plan is used: the quote, the condition, and Confirm (twice for an unclear verdict). */
function ConfirmBlock({ card, onConfirm }: { card: PlanCard; onConfirm: () => void }) {
  const [asking, setAsking] = useState(false);
  const id = useId();
  const p = card.plan;
  const risky = p.verdict === 'unclear_off';
  const twice = risky || p.verdict === 'unclear';
  return (
    <div className="plan-card__terms" data-verdict={p.verdict}>
      <p id={id} className="plan-card__ask">
        <Icon name={risky ? 'warn' : 'info'} size={13} />
        <span>
          {risky
            ? `${p.maker} bars other apps from using its sign-in. Using it here may put your ${p.maker} account at risk.`
            : `${PLAN_VERDICT_WORDS[p.verdict]}. Read ${p.maker}’s words, then confirm.`}
        </span>
      </p>
      <Quote card={card} />
      {p.condition ? <p className="plan-card__cond">{p.condition}</p> : null}
      {twice && !asking ? (
        <Button type="button" size="sm" onClick={() => setAsking(true)}>
          {risky ? 'Use anyway' : 'Read and confirm'}
        </Button>
      ) : (
        <div className="plan-card__confirm" role="group" aria-labelledby={id}>
          <Button type="button" size="sm" variant={risky ? 'danger' : 'primary'} onClick={onConfirm}>
            {risky ? `Use ${p.short} anyway` : 'Confirm and connect'}
          </Button>
          {twice ? (
            <Button type="button" size="sm" onClick={() => setAsking(false)}>
              {risky ? 'Keep it off' : 'Not now'}
            </Button>
          ) : null}
        </div>
      )}
    </div>
  );
}

/** Behind one disclosure: the terms, what NVX Ancile keeps to, the published limits and peak hours. */
function TermsAndLimits({ card }: { card: PlanCard }) {
  const p = card.plan;
  const keeps = keepsWords(p);
  return (
    <details className="plan-card__details">
      <summary>Terms and limits</summary>
      <div className="plan-card__said">
        <p className="plan-card__verdict">{PLAN_VERDICT_WORDS[p.verdict]}</p>
        <Quote card={card} />
        {p.condition ? <p>{p.condition}</p> : null}
        {p.note ? <p className="mute">{p.note}</p> : null}
        {keeps.map((k) => (
          <p key={k}>{k}</p>
        ))}
        {card.published_words.length ? (
          <div>
            <p className="mute">
              Published by {p.maker}
              {p.published_url ? (
                <>
                  {' '}
                  (
                  <a href={p.published_url} target="_blank" rel="noreferrer">
                    its page
                  </a>
                  )
                </>
              ) : null}
              , checked {dayWords(p.checked_on)}:
            </p>
            <ul className="plan-card__limits">
              {card.published_words.map((w) => (
                <li key={w}>{w}</li>
              ))}
            </ul>
          </div>
        ) : null}
        {card.peak_words ? <p>{card.peak_words}</p> : null}
        <p className="mute">{readingWords(card)}</p>
      </div>
    </details>
  );
}

/** One plan, in whatever state it is in. Pure: the gallery draws it from fixtures. */
export function PlanCardView({ card, actions }: { card: PlanCard; actions: PlanCardActions }) {
  const titleId = useId();
  const p = card.plan;
  const asks = card.state === 'connecting' || card.state === 'unclear';
  const counted = card.quotas.some((q) => q.from === 'ancile_count');
  const waiting = card.queue && card.queue.waiting > 0 ? card.queue.waiting : 0;
  return (
    <section className="plan-card m-raised" aria-labelledby={titleId} data-state={card.state}>
      <header className="plan-card__head">
        <span className="plan-card__glyph" aria-hidden="true">
          <Icon name="key" size={16} />
        </span>
        <div className="plan-card__words">
          <h3 id={titleId} className="plan-card__title">
            {p.name}
            <span className="plan-card__maker mute"> by {p.maker}</span>
          </h3>
          <p
            className="plan-card__line"
            data-grey={card.state === 'waiting' || undefined}
            title={
              // EH1c: why the line is NVX Ancile's count although the maker reports one (its reply was unreadable).
              [card.report_note, counted ? readingWords(card) : null].filter(Boolean).join(' ') || undefined
            }
          >
            {card.line}
          </p>
        </div>
        <span className="plan-card__state" data-state={card.state}>
          {PLAN_STATE_WORDS[card.state]}
        </span>
      </header>

      {asks ? <ConfirmBlock card={card} onConfirm={actions.onConfirm} /> : null}

      {waiting || card.peak_now ? (
        <p className="plan-card__meta" data-text="meta">
          {waiting
            ? `${waiting} waiting in line${card.queue?.limit === 1 ? ': it allows one request at a time' : ''}`
            : null}
          {waiting && card.peak_now ? ' · ' : null}
          {card.peak_now ? 'Peak hours now' : null}
        </p>
      ) : null}

      <div className="plan-card__action">
        {card.state === 'signed_out' && card.engine && card.engine !== 'claude-code' ? (
          <Button type="button" variant="primary" size="sm" onClick={actions.onSignIn}>
            Sign in
          </Button>
        ) : null}
        {card.state === 'signed_out' && card.engine === 'claude-code' ? (
          <p className="mute">Sign in from the Claude Code card above.</p>
        ) : null}
        {card.state === 'needs_tool' ? (
          <Button type="button" size="sm" onClick={actions.onCheck}>
            Check again
          </Button>
        ) : null}
      </div>

      {asks ? null : <TermsAndLimits card={card} />}
    </section>
  );
}

export function PlansGroup() {
  const q = useContext(SearchContext);
  const plans = usePlans();
  if (!matches(q, 'Plans', KEYWORDS, ...(plans.data?.items ?? []).map((c) => c.plan.name))) return null;
  return (
    <Block title="Plans" lede={PLANS_LEDE}>
      <div className="setting" data-stack>
        {plans.isPending ? (
          <Skeleton lines={3} label="Reading your plans" />
        ) : !plans.data ? (
          <LoadFailed error={plans.error} what="the plans" onRetry={() => void plans.refetch()} />
        ) : (
          <div className="plan-cards">
            {plans.data.items.map((card) => (
              <PlanCardView
                key={card.plan.id}
                card={card}
                actions={{
                  onConfirm: () => void confirmPlan(card),
                  onSignIn: () => {
                    if (card.engine) void signInToEngine(card.engine).then(() => plans.refetch());
                  },
                  onCheck: () => void plans.refetch(),
                }}
              />
            ))}
          </div>
        )}
        {/* A served list that is refused (signature, issuer, an older seq) fails quietly: the list in force stays. */}
      </div>
    </Block>
  );
}
