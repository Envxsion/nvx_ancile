/**
 * ------------------------------------------------------------------
 *  Title    |  A free offer that stops answering mid-turn
 *  Ref      |  FR1b · spec FR1b · gateway/gateway.ts
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Tell "this free offer is gone" and "this free offer is
 *           |  out of quota" from every other way a call can fail, and
 *           |  mark the offer for the catalogue's next check, so the
 *           |  next request does not walk into it again.
 *  How      |  readFailure() reads one failed attempt (the HTTP status,
 *           |  the wait the provider asked for, its words). FreeMover
 *           |  is the gateway's observer: it looks only at models that
 *           |  are free offers in the catalogue and never at a model on
 *           |  this computer. The chain walk itself is the gateway's:
 *           |  it already moves on to the next model, once, with a
 *           |  fallback event.
 *  Note     |  A 404 or 410, or words that say the model is not served
 *           |  any more, mean gone. A 429 that asks for more than ten
 *           |  seconds, or says the day's free quota is used, means out
 *           |  of quota. A short rate limit, a server error and a stop
 *           |  are not either. What the mark keeps is our own sentence,
 *           |  never the provider's text.
 * ------------------------------------------------------------------
 */

import type { FreeMark, ModelConfig } from '@nvx/contracts';
import type { FailedAttempt, GatewayObserver } from '../gateway/gateway';
import type { FreeReader } from './reader';

/** The gateway's own limit for waiting and asking the same model again (gateway.ts SHORT_RETRY_AFTER_MS). */
const SHORT_WAIT_MS = 10_000;
const HOUR = 3_600_000;
const MIN_WAIT_MS = 60_000;
const MAX_WAIT_MS = 24 * HOUR;

const GONE_WORDS =
  /no endpoints found|model (?:is )?(?:not found|does not exist|no longer (?:available|served))|(?:has been|was) (?:removed|deprecated|retired|decommissioned)|decommissioned/i;
const QUOTA_WORDS =
  /free[- ]models?[- ]per[- ]day|per[- ]day|daily (?:limit|quota|free)|(?:free )?quota (?:exceeded|exhausted|used)|out of (?:free )?quota|exceeded (?:your |the )?(?:daily|free)/i;

export interface Stopped {
  why: FreeMark['why'];
  /** Out of quota: when to try again; gone: null (the next check decides). */
  until: string | null;
  /** Our own sentence for the list. */
  detail: string;
}

/** What one failed attempt says about the offer behind it, or null when it says nothing about the offer. */
export function readFailure(
  a: Pick<FailedAttempt, 'errorClass' | 'detail' | 'status' | 'retryAfterMs' | 'code'>,
  nowMs: number,
): Stopped | null {
  // A refusal or a window too small is about the request, not the offer; a named provider.* refusal is the account's.
  if (a.errorClass === 'refusal' || a.errorClass === 'context_overflow') return null;
  if (a.code === 'provider.model_not_permitted' || a.code === 'provider.no_credit') return null;
  const words = a.detail;
  if (a.status === 404 || a.status === 410 || (a.status === undefined && GONE_WORDS.test(words)))
    return {
      why: 'gone',
      until: null,
      detail: `The provider answered ${a.status ?? 'an error'} during a request: the model was not found.`,
    };
  if (a.status === 429) {
    const asked = a.retryAfterMs;
    const long = asked !== undefined && asked > SHORT_WAIT_MS;
    if (!long && !QUOTA_WORDS.test(words)) return null;
    const wait = Math.min(MAX_WAIT_MS, Math.max(MIN_WAIT_MS, asked ?? HOUR));
    return {
      why: 'out_of_quota',
      until: new Date(nowMs + wait).toISOString(),
      detail:
        asked !== undefined
          ? 'The provider answered 429 and asked for a long wait: the free quota is used.'
          : 'The provider answered 429 and said the free quota is used.',
    };
  }
  return null;
}

/** The gateway's observer for free offers (wiring/fr1b.ts hands it to `gateway.observe`). */
export class FreeMover implements GatewayObserver {
  constructor(
    private readonly reader: FreeReader,
    private readonly isLocal: (m: ModelConfig) => boolean,
    private readonly now: () => number = Date.now,
  ) {}

  failed = (model: ModelConfig, attempt: FailedAttempt): void => {
    const offer = this.reader.freeOfferOf(model, this.isLocal(model));
    if (!offer) return;
    const stopped = readFailure(attempt, this.now());
    if (!stopped) return;
    this.reader.mark(offer.id, stopped.why, { until: stopped.until, detail: stopped.detail });
  };
}
