/**
 * ------------------------------------------------------------------
 *  Title    |  The free catalogue
 *  Ref      |  FR1 · spec FR1 · models/watch/service.ts
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Once a day, say which models and plans are free right
 *           |  now, for how long, within what limits and on what data
 *           |  terms, and whether each may be used.
 *  How      |  A check reads OpenRouter's public list and models.dev
 *           |  (offers priced at zero), adds the providers' official
 *           |  free tiers from the table (tiers.ts), the models on
 *           |  this computer and the plans already paid for, then
 *           |  merges them into one offer per id. An offer keeps its
 *           |  first seen and moves its last seen. Its status:
 *           |   quarantined: its name imitates another maker's model.
 *           |   paused: its terms or limits got worse since the
 *           |     person last looked; it waits for them.
 *           |   unconfirmed: only the registry says it is free.
 *           |   usable: the provider's own answer backs it, or two
 *           |     third-party sources agree.
 *           |   gone: no longer listed (kept 30 days).
 *           |  A source that failed changes nothing it alone knew: an
 *           |  offer is "gone" only when every source that had listed
 *           |  it was read this time and did not.
 *  Note     |  Never the only source: models.dev alone cannot make an
 *           |  offer usable, and the provider's own list wins any
 *           |  disagreement. Offers that only work inside another
 *           |  company's app are left out altogether. FR2 (moving on
 *           |  when an offer vanishes mid-turn) reads this list and is
 *           |  TODO(phase-5).
 * ------------------------------------------------------------------
 */

import {
  AncileError,
  type DataTerms,
  type FreeCatalogueReport,
  type FreeCheckState,
  type FreeClaim,
  type FreeEnd,
  type FreeLimits,
  type FreeMark,
  type FreeOffer,
  type FreeSettings,
  type FreeSkip,
  type FreeSource,
  type FreeSourceCheck,
  type FreeStatus,
  limitsGotTighter,
  NO_END,
  NO_LIMITS,
  TERMS_WORDS,
  termsGotWorse,
  termsRank,
} from '@nvx/contracts';
import { type JsonGetter, listError } from '../models/watch/listers';
import { notFound } from '../obs/errors';
import { logFor } from '../obs/logger';
import { SETTING, type SettingsStore } from '../settings';
import { boundedJson } from './fetch';
import { appOnlyFor, imitates, isPaidPlanProvider, isStealth, modelKey, usableFor } from './rules';
import { type DevFree, type OpenRouterRead, readModelsDev, readOpenRouter } from './sources';
import { type FreeStore, KEEP_GONE_DAYS } from './store';
import { TIERS, type TierEntry } from './tiers';

const log = logFor('free-catalogue');

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
export const CHECK_EVERY_MS = DAY;
export const MANUAL_MIN_GAP_MS = 60_000;
/** How many left-out offers the saved state names (the rest are only counted). */
export const MAX_SKIPPED_KEPT = 200;

/** The part of a model watch row the catalogue reads: the provider's own list and price. */
export interface WatchRowLike {
  provider: string;
  provider_model: string;
  price: { input_per_mtok: number; output_per_mtok: number } | null;
  price_source: string | null;
  lifecycle: 'active' | 'deprecated' | 'retired';
}

export interface FreeDeps {
  store: FreeStore;
  settings: SettingsStore;
  get?: JsonGetter;
  now?: () => number;
  tiers?: () => readonly TierEntry[];
  /** The model watch's rows: what each provider's own list says, and its own price. */
  watchRows?: () => Promise<readonly WatchRowLike[]>;
  /** Models that run on this computer. */
  localModels?: () => Promise<readonly { id: string; name: string; context_window: number | null }[]>;
  /** Plans you already pay for, ready to use (the fabric's plan sources). */
  plans?: () => Promise<readonly { id: string; name: string; provider: string }[]>;
  /** How well it does on your own work (TV1): null until a score exists. TODO(phase-5): TV1. */
  ownScore?: (offerId: string) => number | null;
  /** The test profile or a live test run is on (gateway/e2e-guard.ts): the check never reaches the network. */
  blocked?: () => boolean;
}

const checkOff = () =>
  new AncileError({
    code: 'free.check_off',
    title: 'The free models check is off',
    hint: 'Turn it on in Settings, Models, Free models. It reads two public lists once a day and sends nothing about you but this computer’s address.',
    status: 409,
    errorClass: 'permanent',
  });

const tooSoon = () =>
  new AncileError({
    code: 'free.check_too_soon',
    title: 'The free models were checked a moment ago',
    hint: 'The list can be checked again after a minute. Try again shortly.',
    status: 429,
    errorClass: 'permanent',
    retryable: true,
  });

const lookNotNeeded = (name: string, status: FreeStatus) =>
  new AncileError({
    code: 'free.look_not_needed',
    title: `${name} has nothing waiting for you`,
    hint:
      status === 'quarantined'
        ? 'A quarantined offer stays out of use: its name imitates another maker’s model.'
        : 'Only a paused offer waits for you to look. This one is not paused.',
    status: 409,
    errorClass: 'permanent',
  });

const SOURCE_ORDER: Record<FreeSource, number> = {
  openrouter: 0,
  models_dev: 1,
  provider_table: 2,
  local: 3,
  plan: 4,
};

const SOURCE_WORDS: Record<FreeSource, string> = {
  openrouter: 'OpenRouter',
  models_dev: 'models.dev',
  provider_table: 'a secondary summary',
  local: 'this computer',
  plan: 'your plan',
};

/** Sources that need no network to be read: they are always "read this time". */
const ALWAYS_READ: readonly FreeSource[] = ['provider_table', 'local', 'plan'];

const STATUS_ORDER: Record<FreeStatus, number> = {
  usable: 0,
  paused: 1,
  quarantined: 2,
  unconfirmed: 3,
  gone: 4,
};
const KIND_ORDER = { local: 0, plan: 1, tier: 2, model: 3 } as const;

interface Candidate {
  id: string;
  kind: FreeOffer['kind'];
  provider: string;
  provider_name: string;
  model: string | null;
  name: string;
  claims: FreeClaim[];
  context: number | null;
  end: FreeEnd;
  description: string | null;
  tier: TierEntry | null;
  /** A public page that states this offer, when the offer has its own. */
  page: string | null;
}

const NEVER: FreeCheckState = {
  checked_at: null,
  attempt_at: null,
  ok: true,
  failures: 0,
  next_at: null,
  sources: [],
  skipped: [],
};

const backoffMs = (failures: number) => Math.min(DAY, HOUR * 2 ** Math.max(0, failures - 1));

/** Which of the evidence rules a set of claims meets, in words. */
export function evidence(claims: readonly FreeClaim[]): { ok: boolean; reason: string } {
  if (claims.some((c) => c.own)) {
    const own = claims.find((c) => c.own);
    return {
      ok: true,
      reason:
        own?.source === 'local'
          ? 'Runs on this computer.'
          : own?.source === 'plan'
            ? 'Included in a plan you already pay for.'
            : 'The provider’s own answer says it is free.',
    };
  }
  const outside = new Set(claims.map((c) => c.source));
  if (outside.size >= 2) return { ok: true, reason: 'Two sources agree that it is free.' };
  const who = [...outside].map((s) => SOURCE_WORDS[s]).join(' and ') || 'No source';
  return {
    ok: false,
    reason: `Only ${who} lists this as free. It waits for the provider’s own page or a second source.`,
  };
}

/** Raise a baseline of limits to the larger of each figure the two state. */
function raised(before: FreeLimits, now: FreeLimits): FreeLimits {
  const out = { ...before };
  const keys = [
    'requests_per_minute',
    'requests_per_day',
    'requests_per_month',
    'tokens_per_minute',
    'tokens_per_day',
    'tokens_per_month',
  ] as const;
  for (const k of keys) {
    const a = before[k];
    const b = now[k];
    out[k] = a === null ? b : b === null ? a : Math.max(a, b);
  }
  return out;
}

export class FreeCatalogue {
  private readonly get: JsonGetter;
  private readonly now: () => number;
  private readonly tiers: () => readonly TierEntry[];
  private queue: Promise<unknown> = Promise.resolve();
  private readonly listeners: (() => void)[] = [];

  constructor(private readonly deps: FreeDeps) {
    this.get = deps.get ?? boundedJson;
    this.now = deps.now ?? Date.now;
    this.tiers = deps.tiers ?? (() => TIERS);
  }

  private iso(ms = this.now()) {
    return new Date(ms).toISOString();
  }

  // ---- Settings and state ----

  /** Off while the test profile or a live test run is on, whatever the person chose: nothing reaches the network. */
  async settings(): Promise<FreeSettings> {
    const s = await this.deps.settings.get<FreeSettings>(SETTING.freeSettings);
    return { check: !this.deps.blocked?.() && (s?.check ?? true) };
  }

  async setCheck(on: boolean): Promise<void> {
    await this.deps.settings.set(SETTING.freeSettings, { check: on });
  }

  async state(): Promise<FreeCheckState> {
    return (await this.deps.settings.get<FreeCheckState>(SETTING.freeCheck)) ?? NEVER;
  }

  /** The daily rule: a good check is repeated after 24 hours; a failed one after a growing wait. */
  private due(s: FreeCheckState): boolean {
    const now = this.now();
    if (!s.attempt_at) return true;
    if (s.ok) return !s.checked_at || now - Date.parse(s.checked_at) >= CHECK_EVERY_MS;
    return !s.next_at || now >= Date.parse(s.next_at);
  }

  /** The model watch's tick calls this: it checks only when a check is due, and never throws. */
  async checkIfDue(signal?: AbortSignal): Promise<boolean> {
    try {
      if (!(await this.settings()).check) return false;
      const state = await this.state();
      // FR1b: an offer that stopped answering mid-turn is looked at sooner than the day's rhythm says.
      if (!this.due(state) && !(await this.markWaiting(state))) return false;
      await this.run(signal);
      return true;
    } catch (err) {
      log.warn({ code: (err as AncileError).code }, 'the free catalogue check did not finish');
      return false;
    }
  }

  /** Check now, for a person who pressed the button: at most once a minute. */
  async checkNow(signal?: AbortSignal): Promise<void> {
    if (!(await this.settings()).check) throw checkOff();
    await this.run(signal, true);
  }

  /** One check at a time. A press is judged inside the line, so two presses at once read once. */
  private run(signal?: AbortSignal, manual = false): Promise<void> {
    const next = this.queue.then(async () => {
      if (manual) {
        const s = await this.state();
        if (s.attempt_at && this.now() - Date.parse(s.attempt_at) < MANUAL_MIN_GAP_MS) throw tooSoon();
      }
      await this.runOnce(signal);
    });
    this.queue = next.catch(() => undefined);
    return next;
  }

  // ---- The check ----

  private async runOnce(signal?: AbortSignal): Promise<void> {
    const at = this.iso();
    const today = at.slice(0, 10);
    const prevState = await this.state();
    const sources: FreeSourceCheck[] = [];
    const failure = (source: FreeSource, host: string, err: unknown): FreeSourceCheck => {
      const e = err instanceof AncileError ? err : listError(err, host);
      log.warn({ source, code: e.code }, 'a free offer source could not be read');
      return { source, ok: false, count: 0, error_code: e.code, error_title: e.title };
    };

    let or: OpenRouterRead | null = null;
    let dev: readonly DevFree[] | null = null;
    try {
      or = await readOpenRouter(this.get, signal);
      sources.push({
        source: 'openrouter',
        ok: true,
        count: or.free.length,
        error_code: null,
        error_title: null,
      });
    } catch (err) {
      sources.push(failure('openrouter', 'openrouter.ai', err));
    }
    try {
      dev = await readModelsDev(this.get, signal);
      sources.push({
        source: 'models_dev',
        ok: true,
        count: dev.length,
        error_code: null,
        error_title: null,
      });
    } catch (err) {
      sources.push(failure('models_dev', 'models.dev', err));
    }

    const read = new Set<FreeSource>(ALWAYS_READ);
    if (or) read.add('openrouter');
    if (dev) read.add('models_dev');

    const skipped: FreeSkip[] = [];
    const cands = await this.candidates({ at, or, dev, skipped });
    const prev = new Map((await this.deps.store.all()).map((o) => [o.id, o]));

    const out: FreeOffer[] = [];
    for (const c of cands.values()) out.push(this.build(c, prev.get(c.id), read, at, today));
    const remove: string[] = [];
    const cutoff = Date.parse(at) - KEEP_GONE_DAYS * DAY;
    for (const [id, p] of prev) {
      if (cands.has(id)) continue;
      if (p.status === 'gone') {
        if (Date.parse(p.last_seen) < cutoff) remove.push(id);
        continue;
      }
      // Not listed this time. Gone only if everything that had listed it was read and did not.
      if (p.claims.every((c) => read.has(c.source)))
        out.push({
          ...p,
          status: 'gone',
          status_reason: `No longer listed. Last seen ${p.last_seen.slice(0, 10)}.`,
        });
    }
    await this.deps.store.put(out);
    if (remove.length) await this.deps.store.remove(remove);
    this.changed();

    const ok = sources.every((s) => s.ok);
    const anyOk = sources.some((s) => s.ok);
    const failures = ok ? 0 : prevState.failures + 1;
    const state: FreeCheckState = {
      checked_at: anyOk ? at : prevState.checked_at,
      attempt_at: at,
      ok,
      failures,
      next_at: this.iso(this.now() + (ok ? CHECK_EVERY_MS : backoffMs(failures))),
      sources,
      skipped: skipped.slice(0, MAX_SKIPPED_KEPT),
    };
    await this.deps.settings.set(SETTING.freeCheck, state);
    log.info(
      { offers: out.length, usable: out.filter((o) => o.status === 'usable').length, ok },
      'checked the free offers',
    );
  }

  /** Every offer any source claims this time, merged by id. */
  private async candidates(a: {
    at: string;
    or: OpenRouterRead | null;
    dev: readonly DevFree[] | null;
    skipped: FreeSkip[];
  }): Promise<Map<string, Candidate>> {
    const tiers = this.tiers();
    const byProvider = new Map(tiers.map((t) => [t.provider, t]));
    const byRegistry = new Map(tiers.flatMap((t) => t.registry_ids.map((r) => [r, t] as const)));
    const claim = (source: FreeSource, own: boolean): FreeClaim => ({ source, own, seen_at: a.at });
    const cands = new Map<string, Candidate>();
    const skip = (id: string, why: FreeSkip['why']) => {
      if (!a.skipped.some((s) => s.id === id)) a.skipped.push({ id, why });
    };
    const add = (c: Candidate) => {
      const had = cands.get(c.id);
      if (!had) cands.set(c.id, c);
      else {
        had.claims.push(...c.claims);
        had.context ??= c.context;
        if (had.end.kind === 'unknown') had.end = c.end;
        had.tier ??= c.tier;
      }
    };

    const orTier = byProvider.get('openrouter') ?? null;
    for (const f of a.or?.free ?? [])
      add({
        id: `openrouter/${f.id}`,
        kind: 'model',
        provider: 'openrouter',
        provider_name: 'OpenRouter',
        model: f.id,
        name: f.name,
        claims: [claim('openrouter', true)],
        context: f.context,
        end: f.ends ? { kind: 'known', at: f.ends, note: null } : NO_END,
        description: f.description,
        tier: orTier,
        page: `https://openrouter.ai/${f.id}`,
      });
    for (const id of a.or?.priced ?? []) skip(`openrouter/${id}`, 'priced');

    const rows = a.dev && this.deps.watchRows ? await this.deps.watchRows() : [];
    for (const d of a.dev ?? []) {
      const tier = byRegistry.get(d.registry) ?? null;
      const provider = tier?.provider ?? d.registry;
      const id = `${provider}/${d.model}`;
      if (appOnlyFor(d.registry) || appOnlyFor(provider)) {
        skip(id, 'app_only');
        continue;
      }
      // A paid plan whose per-token cost is zero because it is included, and a local runtime the local source
      // already covers: each is named once, by its provider, not once for each model.
      if (isPaidPlanProvider(d.registry, d.provider_name)) {
        skip(d.registry, 'paid_plan');
        continue;
      }
      if (d.loopback) {
        skip(d.registry, 'local_runtime');
        continue;
      }
      const base: Candidate = {
        id,
        kind: 'model',
        provider,
        provider_name: tier?.provider_name ?? d.provider_name,
        model: d.model,
        name: d.name,
        claims: [claim('models_dev', false)],
        context: d.context,
        end: d.deprecated
          ? { kind: 'expected', at: null, note: 'models.dev marks this model as deprecated.' }
          : NO_END,
        description: null,
        tier,
        page: 'https://models.dev',
      };
      if (provider === 'openrouter' && a.or) {
        // OpenRouter's own list decides for OpenRouter's models.
        if (a.or.free.some((f) => f.id === d.model)) add({ ...base, context: null });
        else if (a.or.pricedIds.has(d.model)) skip(id, 'priced');
        else skip(id, 'not_listed_by_provider');
        continue;
      }
      // The provider's own list, when it prices the model, decides over the registry.
      const row = rows.find((r) => r.provider === provider && r.provider_model === d.model);
      if (
        row?.price &&
        row.price_source === 'provider' &&
        (row.price.input_per_mtok > 0 || row.price.output_per_mtok > 0)
      ) {
        skip(id, 'provider_prices_it');
        continue;
      }
      // The provider's own page names this model as free.
      if (tier?.models?.some((m) => modelKey(m) === modelKey(d.model))) {
        base.claims.push(claim('provider_table', tier.confirmed));
        base.page = tier.source_url;
      }
      add(base);
    }

    for (const t of tiers) {
      if (t.emits !== 'tier') continue;
      add({
        id: `${t.provider}/tier:free-plan`,
        kind: 'tier',
        provider: t.provider,
        provider_name: t.provider_name,
        model: null,
        name: t.name,
        claims: [claim('provider_table', t.confirmed)],
        context: null,
        end: t.end,
        description: null,
        tier: t,
        page: t.source_url,
      });
    }
    for (const m of (await this.deps.localModels?.()) ?? [])
      add({
        id: `local/${m.id}`,
        kind: 'local',
        provider: 'local',
        provider_name: 'This computer',
        model: m.id,
        name: m.name,
        claims: [claim('local', true)],
        context: m.context_window,
        end: NO_END,
        description: null,
        tier: null,
        page: null,
      });
    for (const p of (await this.deps.plans?.()) ?? [])
      add({
        id: `plan/${p.id}`,
        kind: 'plan',
        provider: p.provider,
        provider_name: p.name,
        model: null,
        name: p.name,
        claims: [claim('plan', true)],
        context: null,
        end: NO_END,
        description: null,
        tier: null,
        page: null,
      });
    return cands;
  }

  /** One candidate plus what was stored before, as an offer with its status. */
  private build(
    c: Candidate,
    prev: FreeOffer | undefined,
    read: ReadonlySet<FreeSource>,
    at: string,
    today: string,
  ): FreeOffer {
    // Claims of a source that could not be read this time stand as they were.
    const kept = (prev?.claims ?? []).filter(
      (x) => !read.has(x.source) && !c.claims.some((y) => y.source === x.source),
    );
    const claims = [...c.claims, ...kept].sort((x, y) => SOURCE_ORDER[x.source] - SOURCE_ORDER[y.source]);
    const t = c.tier;
    const stealth =
      c.kind === 'model' &&
      isStealth({ provider: c.provider, model: c.model ?? '', description: c.description });

    let limits: FreeLimits = t?.limits ?? NO_LIMITS;
    let terms: DataTerms = t?.data_terms ?? 'unknown';
    let termsSource = t?.terms_source ?? null;
    let termsRead = t?.terms_read ?? null;
    let termsNote = t?.terms_note ?? null;
    if (c.kind === 'local') {
      limits = { ...NO_LIMITS, note: 'No limit but this computer’s hardware.' };
      terms = 'zero_retention';
      termsNote = 'Runs on this computer. Nothing is sent out.';
    } else if (c.kind === 'plan') {
      limits = { ...NO_LIMITS, note: 'Within your plan’s limits; no extra charge.' };
      terms = 'unknown';
      termsNote = 'Depends on the plan’s own privacy settings.';
    } else if (stealth) {
      terms = 'unknown';
      termsSource = null;
      termsRead = null;
      termsNote = 'A model with no named owner: nothing says who keeps what you send.';
    }

    const imit =
      c.kind === 'model' ? imitates({ provider: c.provider, model: c.model ?? '', name: c.name }) : null;

    // The terms and limits the person last looked at; a first sighting is not a change.
    let lookedTerms = prev?.looked_terms ?? terms;
    let lookedLimits = prev?.looked_limits ?? limits;
    const worseTerms = termsGotWorse(lookedTerms, terms);
    const worseLimits = limitsGotTighter(lookedLimits, limits);
    if (!worseTerms && termsRank(terms) < termsRank(lookedTerms)) lookedTerms = terms;
    if (!worseLimits) lookedLimits = raised(lookedLimits, limits);

    let status: FreeStatus;
    let reason: string;
    if (imit) {
      status = 'quarantined';
      reason = `The name looks like ${imit.maker_name}’s model, but this provider is not ${imit.maker_name}. It stays out of use.`;
    } else if (worseTerms || worseLimits) {
      status = 'paused';
      const parts: string[] = [];
      if (worseTerms)
        parts.push(`Terms changed from “${TERMS_WORDS[lookedTerms]}” to “${TERMS_WORDS[terms]}”.`);
      if (worseLimits) parts.push('A free limit got tighter.');
      reason = `${parts.join(' ')} It stays paused until you look.`;
    } else {
      const e = evidence(claims);
      status = e.ok ? 'usable' : 'unconfirmed';
      reason = e.reason;
    }

    const sourceUrl = c.page;
    const sourceRead = sourceUrl === null ? null : sourceUrl === t?.source_url ? t.source_read : today;
    const marked = markAfterCheck(prev?.marked, c.claims, read, at);
    return {
      id: c.id,
      kind: c.kind,
      provider: c.provider,
      provider_name: c.provider_name,
      model: c.model,
      name: c.name,
      limits,
      context_window: c.context ?? prev?.context_window ?? null,
      data_terms: terms,
      terms_source: termsSource,
      terms_read: termsRead,
      terms_note: termsNote,
      source_url: sourceUrl,
      source_read: sourceUrl ? sourceRead : null,
      first_seen: prev?.first_seen ?? at,
      last_seen: at,
      end: c.end,
      stealth,
      claims,
      status,
      status_reason: reason,
      paused_since: status === 'paused' ? (prev?.paused_since ?? at) : null,
      looked_terms: lookedTerms,
      looked_limits: lookedLimits,
      own_score: this.deps.ownScore?.(c.id) ?? null,
      ...(marked && { marked }),
    };
  }

  // ---- What the Cockpit reads ----

  async report(ctx?: { private: boolean }): Promise<FreeCatalogueReport> {
    const offers = (await this.deps.store.all()).sort(
      (a, b) =>
        STATUS_ORDER[a.status] - STATUS_ORDER[b.status] ||
        KIND_ORDER[a.kind] - KIND_ORDER[b.kind] ||
        a.name.localeCompare(b.name),
    );
    const counts: Record<FreeStatus, number> = {
      usable: 0,
      unconfirmed: 0,
      paused: 0,
      quarantined: 0,
      gone: 0,
    };
    for (const o of offers) counts[o.status]++;
    return {
      offers: offers.map((o) => ({ ...o, here: ctx ? usableFor(this.unexpired(o), ctx) : null })),
      check: await this.state(),
      settings: await this.settings(),
      counts,
      credits: [
        { name: 'OpenRouter’s public model list', url: 'https://openrouter.ai/models' },
        { name: 'models.dev (MIT)', url: 'https://models.dev' },
      ],
    };
  }

  /** The person has read what changed: the paused offer resumes, with its new terms in view. */
  look(id: string): Promise<FreeOffer> {
    // In the same line as a check, so a check that is reading cannot write over what the person just said.
    const next = this.queue.then(() => this.lookOnce(id));
    this.queue = next.catch(() => undefined);
    return next;
  }

  private async lookOnce(id: string): Promise<FreeOffer> {
    const o = (await this.deps.store.all()).find((x) => x.id === id);
    if (!o) throw notFound('That offer');
    if (o.status !== 'paused') throw lookNotNeeded(o.name, o.status);
    const e = evidence(o.claims);
    const next: FreeOffer = {
      ...o,
      looked_terms: o.data_terms,
      looked_limits: o.limits,
      paused_since: null,
      status: e.ok ? 'usable' : 'unconfirmed',
      status_reason: e.reason,
    };
    await this.deps.store.put([next]);
    this.changed();
    return next;
  }

  // ---- FR1b: what a turn learned, and who reads the list ----

  /** The offers as saved (routing's reader keeps a snapshot of them). */
  offers(): Promise<FreeOffer[]> {
    return this.deps.store.all();
  }

  /** Told after any change to a saved offer, so a reader can read again. Never throws. */
  onChange(fn: () => void): void {
    this.listeners.push(fn);
  }

  private changed(): void {
    for (const fn of this.listeners)
      try {
        fn();
      } catch {
        /* a reader's trouble is never the catalogue's */
      }
  }

  /**
   * An offer answered "gone" or "out of quota" in the middle of a turn. Marked for the next check, which
   * says whether it is really gone (the provider's own list decides) or the quota has come back. In the
   * same line as a check, so the mark is written after one that is reading instead of under it.
   */
  mark(id: string, why: FreeMark['why'], a: { until?: string | null; detail: string }): Promise<boolean> {
    const next = this.queue.then(() => this.markOnce(id, why, a));
    this.queue = next.catch(() => undefined);
    return next;
  }

  private async markOnce(
    id: string,
    why: FreeMark['why'],
    a: { until?: string | null; detail: string },
  ): Promise<boolean> {
    const o = (await this.deps.store.all()).find((x) => x.id === id);
    if (!o || o.status === 'gone') return false;
    const at = this.iso();
    await this.deps.store.put([
      {
        ...o,
        marked: {
          why,
          at,
          until: why === 'out_of_quota' ? (a.until ?? this.iso(this.now() + HOUR)) : null,
          detail: a.detail.slice(0, 240),
        },
      },
    ]);
    this.changed();
    return true;
  }

  /** An out-of-quota mark whose time has passed no longer holds. */
  private unexpired(o: FreeOffer): FreeOffer {
    const m = o.marked;
    return m?.why === 'out_of_quota' && m.until && Date.parse(m.until) <= this.now()
      ? { ...o, marked: null }
      : o;
  }

  /** A mark newer than the last attempt brings the next check forward, but never more than once an hour. */
  private async markWaiting(s: FreeCheckState): Promise<boolean> {
    if (!s.attempt_at) return false;
    const last = Date.parse(s.attempt_at);
    if (this.now() - last < HOUR) return false;
    return (await this.deps.store.all()).some((o) => o.marked && Date.parse(o.marked.at) >= last);
  }
}

/**
 * Does a mark still stand after a check that read the offer? An out-of-quota mark ends with its time.
 * A gone mark ends when the provider's own live list names the offer again (the provider's answer wins);
 * a table or a registry alone cannot undo it.
 */
function markAfterCheck(
  m: FreeMark | null | undefined,
  claims: readonly FreeClaim[],
  read: ReadonlySet<FreeSource>,
  at: string,
): FreeMark | null {
  if (!m) return null;
  if (m.why === 'out_of_quota') return m.until && Date.parse(m.until) <= Date.parse(at) ? null : m;
  const live = claims.some(
    (c) => c.own && c.seen_at === at && read.has(c.source) && c.source !== 'provider_table',
  );
  return live && Date.parse(m.at) < Date.parse(at) ? null : m;
}
