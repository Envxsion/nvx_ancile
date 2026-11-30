/**
 * ------------------------------------------------------------------
 *  Title    |  The free catalogue, read by routing
 *  Ref      |  FR1b · spec FR1b · fabric/free-source.ts
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Give routing a synchronous answer to "may this model
 *           |  answer here?" for the free offers the catalogue knows,
 *           |  and take back what a turn learned: an offer that
 *           |  stopped answering.
 *  How      |  A snapshot of the catalogue's offers (refreshed when the
 *           |  fabric rebuilds and whenever the catalogue changes a
 *           |  row), so a chain is judged without a database read.
 *           |  A registry model is "a free offer" when it is priced at
 *           |  zero, is not on this computer, and the catalogue has an
 *           |  offer under its provider and model id (or its id says
 *           |  :free on OpenRouter and a completed check never listed
 *           |  it). Only status "usable" passes; a private notebook
 *           |  passes nothing but models on this computer; a window
 *           |  smaller than the request is a no. A model the catalogue
 *           |  never judged is not its to refuse.
 *  Note     |  Before the first completed check nothing is judged:
 *           |  routing stays as it was rather than fail on a list that
 *           |  has not been read. mark() takes effect in the snapshot at
 *           |  once and is saved in the background.
 * ------------------------------------------------------------------
 */

import { type FreeMark, type FreeOffer, TERMS_WORDS } from '@nvx/contracts';
import { logFor } from '../obs/logger';
import type { FreeCatalogue } from './catalogue';
import { usableFor } from './rules';

const log = logFor('free-reader');

/** The part of a registry model the reader judges. */
export interface FreeModelLike {
  provider: string;
  provider_model: string;
  price: { input_per_mtok: number; output_per_mtok: number };
}

export type FreeVerdict =
  | { ok: true; why: null; back_at: null; offer: FreeOffer }
  | { ok: false; why: string; back_at: string | null; offer: FreeOffer | null };

/** The catalogue's id for a registry model: `<provider>/<provider's model id>`. */
export const offerIdOf = (m: Pick<FreeModelLike, 'provider' | 'provider_model'>): string =>
  `${m.provider}/${m.provider_model}`;

const priced = (m: FreeModelLike) => m.price.input_per_mtok > 0 || m.price.output_per_mtok > 0;

const tokens = (n: number) => n.toLocaleString('en-GB');

export class FreeReader {
  private offers = new Map<string, FreeOffer>();
  private checkedOnce = false;
  private loading: Promise<void> | null = null;
  private again = false;
  private saving: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly catalogue: Pick<FreeCatalogue, 'offers' | 'state' | 'mark' | 'onChange'>,
    private readonly now: () => number = Date.now,
  ) {
    catalogue.onChange(() => void this.refresh());
  }

  /** Read the catalogue's offers again. Never throws: a failed read keeps the snapshot as it was. */
  refresh(): Promise<void> {
    // A change that arrives while a read is under way gets one more read behind it, never a stale answer.
    if (this.loading) {
      this.again = true;
      return this.loading;
    }
    this.loading = (async () => {
      try {
        do {
          this.again = false;
          const [offers, state] = await Promise.all([this.catalogue.offers(), this.catalogue.state()]);
          this.offers = new Map(offers.map((o) => [o.id, o]));
          this.checkedOnce = state.checked_at !== null;
        } while (this.again);
      } catch (err) {
        log.warn(
          { err: (err as Error).message },
          'the free offers could not be read; routing keeps the last list',
        );
      } finally {
        this.loading = null;
      }
    })();
    return this.loading;
  }

  /** Everything handed to the catalogue to save has been written (tests and a clean stop wait for it). */
  async saved(): Promise<void> {
    await this.saving.catch(() => undefined);
    await this.loading;
  }

  offer(id: string): FreeOffer | undefined {
    return this.offers.get(id);
  }

  /** The offer a registry model is, or null when the catalogue has none for it. */
  offerFor(m: Pick<FreeModelLike, 'provider' | 'provider_model'>): FreeOffer | null {
    return this.offers.get(offerIdOf(m)) ?? null;
  }

  /**
   * The offer behind a model that is a free offer in routing's sense: priced at zero, not on this
   * computer, and a model (not a plan or a tier) in the catalogue. Null for anything else.
   */
  freeOfferOf(m: FreeModelLike, isLocal: boolean): FreeOffer | null {
    if (isLocal || priced(m)) return null;
    const o = this.offerFor(m);
    return o && o.kind === 'model' && o.status !== 'gone' ? o : null;
  }

  /** An out-of-quota mark whose time has passed no longer holds, whether or not a check has cleared it yet. */
  private live(o: FreeOffer): FreeOffer {
    const m = o.marked;
    return m?.why === 'out_of_quota' && m.until && Date.parse(m.until) <= this.now()
      ? { ...o, marked: null }
      : o;
  }

  /**
   * May this model answer here? Null: it is not a free offer, so routing is as it was. Otherwise the
   * catalogue's verdict, with the offer (its limits and the free variant's window) when it has one.
   */
  verdict(
    m: FreeModelLike,
    ctx: { private: boolean; ctxTokens?: number | undefined },
    isLocal: boolean,
  ): FreeVerdict | null {
    if (isLocal || priced(m)) return null;
    const found = this.offerFor(m);
    const o = found && this.live(found);
    if (!o) {
      // An id that says it is free, a list that has been read, and no offer: nothing confirms it.
      if (this.checkedOnce && m.provider === 'openrouter' && m.provider_model.endsWith(':free'))
        return {
          ok: false,
          why: 'No check has listed this model as free, so it is not used until one does.',
          back_at: null,
          offer: null,
        };
      return null;
    }
    if (o.kind !== 'model') return null;
    const here = usableFor(o, ctx);
    if (!here.ok)
      return {
        ok: false,
        why: here.reason ?? o.status_reason,
        back_at: this.markEnd(o.marked),
        offer: o,
      };
    if (ctx.ctxTokens && o.context_window !== null && o.context_window < ctx.ctxTokens)
      return {
        ok: false,
        why: `Its free version holds ${tokens(o.context_window)} tokens and this request needs more.`,
        back_at: null,
        offer: o,
      };
    return { ok: true, why: null, back_at: null, offer: o };
  }

  private markEnd(m: FreeMark | null | undefined): string | null {
    return m?.why === 'out_of_quota' ? m.until : null;
  }

  /**
   * A turn found this offer gone or out of quota. Routing leaves it out from now on; the catalogue
   * keeps the mark and its next check decides. Returns whether the catalogue knew the offer.
   */
  mark(id: string, why: FreeMark['why'], opts: { until?: string | null; detail: string }): boolean {
    const o = this.offers.get(id);
    if (!o || o.status === 'gone') return false;
    const at = new Date(this.now()).toISOString();
    const until =
      why === 'out_of_quota' ? (opts.until ?? new Date(this.now() + 3_600_000).toISOString()) : null;
    // At once in the snapshot, so the very next request is judged with it...
    this.offers.set(id, { ...o, marked: { why, at, until, detail: opts.detail.slice(0, 240) } });
    // ...and saved behind a running check (the catalogue's own line), so a restart keeps it.
    this.saving = this.catalogue.mark(id, why, { until, detail: opts.detail }).catch((err: unknown) => {
      log.warn({ err: (err as Error).message }, 'a free offer mark could not be saved');
    });
    return true;
  }

  /** The Why panel's words for an offer that answered, as it reads now. */
  static termsOf(o: FreeOffer) {
    return {
      offer_id: o.id,
      name: o.name,
      data_terms: o.data_terms,
      terms_words: TERMS_WORDS[o.data_terms],
      terms_read: o.terms_read,
    };
  }
}
