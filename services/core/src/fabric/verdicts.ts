/**
 * ------------------------------------------------------------------
 *  Title    |  The verdict list in force, and your confirmations
 *  Ref      |  roadmap PV2 (PV2a) · spec PV2a §5, §7
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Hold the list of plans and their makers' verdicts that
 *           |  applies now: the one built into this release, or a
 *           |  newer one ancile.nvx.sh signed. Keep which plans you
 *           |  confirmed, and against which verdict.
 *  How      |  A served list is a compact JWS, checked by the one
 *           |  Ed25519 verifier (license/verify.ts verifyEdDsaJws)
 *           |  with its own key map, VERDICT_KEYS, never the licence
 *           |  keys. Its header must be {alg:"EdDSA", kid, typ:
 *           |  "ancile-verdicts+jws"} with kid in the map (any kid in
 *           |  it, so a new key is added a release before the old one
 *           |  is dropped); its payload's iss must be ancile.nvx.sh;
 *           |  its seq must be above the highest seq ever accepted
 *           |  (kept in settings, plans.verdicts_seq; the built-in
 *           |  list's seq is the floor), so a valid signature on an
 *           |  old list is not enough. An accepted list has no expiry:
 *           |  it stands until a higher seq replaces it. Anything else
 *           |  keeps what is in force, quietly.
 *           |  Fetching is on start and then daily, through
 *           |  packages/resilience, and only when the map has a key.
 *           |  A list that makes a plan's verdict stricter than the
 *           |  one you confirmed undoes that confirmation: running
 *           |  work finishes, new work follows the new verdict, and
 *           |  you are told the maker's new words once.
 *  Note     |  No environment override, as with the licence keys:
 *           |  tests pass their own map. Nothing is stored in a file
 *           |  of its own: the last accepted token, its seq and your
 *           |  confirmations are settings.
 * ------------------------------------------------------------------
 */

import {
  AncileError,
  PlanConfirmation,
  type PlanEntry,
  VERDICT_STRICTNESS,
  VERDICTS_ISS,
  VERDICTS_TYP,
  VERDICTS_URL,
  type VerdictCheckOutcome,
  type VerdictList,
  type VerdictListStatus,
  VerdictsPayload,
} from '@nvx/contracts';
import { guarded } from '@nvx/resilience';
import { type KeyMap, verifyEdDsaJws } from '../license/verify';
import { logFor } from '../obs/logger';
import type { SettingsStore } from '../settings';
import { BUILT_IN_LIST } from './plan-list';

const log = logFor('plans');

/** The last accepted token (compact JWS), checked again on start. */
export const VERDICTS_SETTING = 'plans.verdicts';
/** The highest seq ever accepted: a list at or below it is refused, whatever its signature. */
export const VERDICTS_SEQ_SETTING = 'plans.verdicts_seq';
export const CONFIRMED_SETTING = 'plans.confirmed';

/** How often the list is fetched after the first check on start. */
export const VERDICTS_EVERY_MS = 24 * 3_600_000;

/**
 * The keys ancile.nvx.sh signs the verdict list with: kid → raw Ed25519 public key, base64url. Its own keys,
 * never the licence keys. Any kid here is accepted, so rotation is: add v2 in a release, drop v1 a release
 * later. Empty: every served list is refused and the built-in list stands.
 * TODO(phase-5): v1 public key after keygen.
 */
export const VERDICT_KEYS: KeyMap = {};

export type VerifyResult =
  | { ok: true; payload: VerdictsPayload }
  | { ok: false; outcome: Exclude<VerdictCheckOutcome, 'applied' | 'stale_seq' | 'unreachable' | 'off'> };

/** Check a served list: signature (by a key in the map), typ, shape and iss. Never throws. */
export function verifyVerdicts(token: unknown, keys: KeyMap): VerifyResult {
  if (!Object.keys(keys).length) return { ok: false, outcome: 'no_key' };
  if (typeof token !== 'string') return { ok: false, outcome: 'invalid' };
  const jws = verifyEdDsaJws(token, keys);
  if (!jws.ok) return { ok: false, outcome: jws.failure === 'unknown_kid' ? 'unknown_kid' : 'bad_signature' };
  if (jws.header.typ !== VERDICTS_TYP) return { ok: false, outcome: 'wrong_typ' };
  const p = VerdictsPayload.safeParse(jws.payload);
  if (!p.success) return { ok: false, outcome: 'invalid' };
  if (p.data.iss !== VERDICTS_ISS) return { ok: false, outcome: 'wrong_iss' };
  return { ok: true, payload: p.data };
}

/**
 * The list a served payload makes: each entry changes what may change of a plan this release knows (verdict,
 * who may use it, the maker's words, link and day, the tools), and adds a plan it does not know only when the
 * entry names it. A plan the served list leaves out keeps this release's entry.
 */
export function listFrom(payload: VerdictsPayload, base: VerdictList = BUILT_IN_LIST): VerdictList {
  const plans: PlanEntry[] = base.plans.map((p) => ({ ...p }));
  for (const e of payload.entries) {
    const known = plans.findIndex((p) => p.id === e.plan);
    const was = known >= 0 ? plans[known] : undefined;
    if (!was && !(e.name && e.maker && e.short)) continue;
    const next: PlanEntry = {
      id: e.plan,
      name: e.name ?? was?.name ?? e.plan,
      maker: e.maker ?? was?.maker ?? e.plan,
      short: e.short ?? was?.short ?? e.plan,
      through: e.through,
      tools: was?.tools ?? null,
      verdict: e.verdict,
      words: e.words,
      source_url: e.link,
      checked_on: e.checked,
      condition: e.condition !== undefined ? e.condition : (was?.condition ?? null),
      note: e.note !== undefined ? e.note : (was?.note ?? null),
      use: e.use,
      // A plan for one person working by hand keeps to one request at a time unless the list says otherwise.
      concurrency:
        e.concurrency !== undefined
          ? e.concurrency
          : (was?.concurrency ?? (e.use === 'interactive' ? 1 : null)),
      reading: was?.reading ?? 'ancile_count',
      published: was?.published ?? [],
      published_url: was?.published_url ?? null,
      peak: was?.peak ?? null,
    };
    if (was) plans[known] = next;
    else plans.push(next);
  }
  return { seq: payload.seq, issued_at: payload.issued_at, plans };
}

export interface VerdictDeps {
  settings: SettingsStore;
  /** The trusted keys (VERDICT_KEYS by default; tests pass an in-memory map). */
  keys?: KeyMap;
  /** Read the served list (its compact JWS). Absent (tests, the test profile): never fetched. */
  fetchToken?: (signal: AbortSignal) => Promise<string>;
  /** Tell the person once when a maker's verdict got stricter. */
  notify?: (n: { id: string; title: string; body: string }) => void | Promise<void>;
  now?: () => number;
}

/** The default fetch: ancile.nvx.sh's static file, through packages/resilience. */
export function fetchVerdicts(url = VERDICTS_URL): (signal: AbortSignal) => Promise<string> {
  return (outer) =>
    guarded(
      { key: 'nvx-sh-verdicts', timeoutMs: 10_000, retry: { maxAttempts: 2 }, signal: outer },
      async (signal) => {
        const res = await fetch(url, { signal, headers: { accept: 'application/jose, text/plain' } });
        if (!res.ok) throw new Error(`ancile.nvx.sh answered ${res.status}`);
        return (await res.text()).trim();
      },
    );
}

export class PlanBook {
  private list: VerdictList = BUILT_IN_LIST;
  private from: VerdictListStatus['from'] = 'built_in';
  /** The highest seq ever accepted; the built-in list's is the floor. */
  private highest = BUILT_IN_LIST.seq;
  private lastCheck: string | null = null;
  private lastOutcome: VerdictCheckOutcome | null = null;
  private confirmations: Record<string, PlanConfirmation> = {};
  private readonly keys: KeyMap;
  private readonly now: () => number;

  constructor(private readonly deps: VerdictDeps) {
    this.keys = deps.keys ?? VERDICT_KEYS;
    this.now = deps.now ?? Date.now;
  }

  /** Read the highest seq, the last accepted list (checked again) and your confirmations. */
  async load(): Promise<void> {
    const seq = await this.deps.settings.get<number>(VERDICTS_SEQ_SETTING).catch(() => undefined);
    if (typeof seq === 'number' && Number.isInteger(seq) && seq > this.highest) this.highest = seq;
    const saved = await this.deps.settings.get<unknown>(VERDICTS_SETTING).catch(() => undefined);
    if (saved) {
      const v = verifyVerdicts(saved, this.keys);
      // The saved list stands only while its key is still trusted and it is the one the highest seq names.
      if (v.ok && v.payload.seq > BUILT_IN_LIST.seq && v.payload.seq >= this.highest) {
        this.list = listFrom(v.payload);
        this.from = 'nvx_sh';
        this.highest = v.payload.seq;
      }
    }
    const conf =
      (await this.deps.settings.get<Record<string, unknown>>(CONFIRMED_SETTING).catch(() => undefined)) ?? {};
    const out: Record<string, PlanConfirmation> = {};
    for (const [id, c] of Object.entries(conf)) {
      const p = PlanConfirmation.safeParse(c);
      if (p.success) out[id] = p.data;
    }
    this.confirmations = out;
  }

  plans(): readonly PlanEntry[] {
    return this.list.plans;
  }

  entry(id: string): PlanEntry | undefined {
    return this.list.plans.find((p) => p.id === id);
  }

  /** The plan an engine carries (EH1's engine id, or claude-code). */
  byEngine(engineId: string): PlanEntry | undefined {
    return this.list.plans.find((p) => p.through.includes(engineId));
  }

  status(): VerdictListStatus {
    return {
      from: this.from,
      seq: this.list.seq,
      issued_at: this.list.issued_at,
      last_check: this.lastCheck,
      last_outcome: this.lastOutcome,
    };
  }

  /**
   * You confirmed this plan's terms as they stand: a confirmation counts only while the verdict is no
   * stricter than the one you saw. Not allowed is never confirmed.
   */
  confirmed(id: string): boolean {
    const p = this.entry(id);
    const c = this.confirmations[id];
    if (!p || !c || p.verdict === 'against') return false;
    return VERDICT_STRICTNESS[p.verdict] <= VERDICT_STRICTNESS[c.verdict];
  }

  async confirm(id: string, checkedOn: string): Promise<void> {
    const p = this.entry(id);
    if (!p)
      throw new AncileError({
        code: 'request.not_found',
        title: 'That plan is not one NVX Ancile knows',
        hint: 'Reload Settings › Models › Accounts and plans.',
        status: 404,
        errorClass: 'permanent',
      });
    if (p.verdict === 'against')
      throw new AncileError({
        code: 'plans.not_allowed',
        title: `${p.maker}’s terms do not allow other apps to use the ${p.name}`,
        hint: 'It stays off. Use a key for this maker’s models instead.',
        status: 409,
        errorClass: 'permanent',
      });
    if (checkedOn !== p.checked_on)
      throw new AncileError({
        code: 'plans.terms_changed',
        title: `${p.maker}’s terms for the ${p.name} changed while you were reading`,
        hint: 'Read the new words on the card, then confirm again.',
        status: 409,
        errorClass: 'permanent',
      });
    this.confirmations = {
      ...this.confirmations,
      [id]: { at: new Date(this.now()).toISOString(), verdict: p.verdict, checked_on: p.checked_on },
    };
    await this.deps.settings.set(CONFIRMED_SETTING, this.confirmations);
  }

  /** Apply a served list (its compact JWS). Returns what happened; what is in force stays otherwise. */
  async apply(token: unknown): Promise<VerdictCheckOutcome> {
    const v = verifyVerdicts(token, this.keys);
    if (!v.ok) return this.done(v.outcome);
    // A valid signature on an old list is not enough: only a higher seq than any accepted replaces it.
    if (v.payload.seq <= this.highest) return this.done('stale_seq');
    const before = this.list;
    const next = listFrom(v.payload);
    this.list = next;
    this.from = 'nvx_sh';
    this.highest = v.payload.seq;
    await this.deps.settings.set(VERDICTS_SEQ_SETTING, v.payload.seq);
    await this.deps.settings.set(VERDICTS_SETTING, token);
    for (const p of next.plans) {
      const was = before.plans.find((x) => x.id === p.id);
      if (!was || VERDICT_STRICTNESS[p.verdict] <= VERDICT_STRICTNESS[was.verdict]) continue;
      await Promise.resolve(
        this.deps.notify?.({
          id: `ntf_plan_terms_${p.id}_${next.seq}`,
          title: `${p.maker} changed its terms for the ${p.name}`,
          body: `${p.words ? `“${p.words}” ` : ''}New work follows the new terms; anything running now finishes.`,
        }),
      ).catch(() => undefined);
    }
    return this.done('applied');
  }

  /** Fetch and apply ancile.nvx.sh's list now. Never throws: on any failure what is in force stays. */
  async check(signal: AbortSignal = new AbortController().signal): Promise<VerdictCheckOutcome> {
    if (!Object.keys(this.keys).length) return this.done('no_key');
    if (!this.deps.fetchToken) return this.done('off');
    let token: string;
    try {
      token = await this.deps.fetchToken(signal);
    } catch (err) {
      log.info(
        { err: (err as Error).message },
        'the plans list could not be fetched; the one in force stays',
      );
      return this.done('unreachable');
    }
    return this.apply(token);
  }

  private done(o: VerdictCheckOutcome): VerdictCheckOutcome {
    this.lastCheck = new Date(this.now()).toISOString();
    this.lastOutcome = o;
    if (o !== 'applied' && o !== 'no_key' && o !== 'off' && o !== 'unreachable')
      log.info({ outcome: o }, 'a served plans list was not applied; the one in force stays');
    return o;
  }
}
