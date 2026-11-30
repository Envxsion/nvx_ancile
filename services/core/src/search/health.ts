/**
 * ------------------------------------------------------------------
 *  Title    |  Engine health: resting by the kind of failure
 *  Ref      |  WB2 §3 (Health by failure kind) · docs/search.md
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  An engine that fails is left alone for a time that fits
 *           |  how it failed, so the others take over and it is never
 *           |  hammered, and a quiet probe brings it back.
 *  How      |  A 429, or a Retry-After on any reply, rests it for
 *           |  exactly that long. A CAPTCHA or block page rests it for
 *           |  24 hours, never solved and never retried early. A key
 *           |  the engine refuses rests it for 30 minutes. A reply in
 *           |  a shape the adapter does not know rests it for 30
 *           |  minutes with a Health note. A timeout, a server error
 *           |  or a dropped connection is a miss; three straight
 *           |  misses rest it for 5 minutes, doubling (to an hour)
 *           |  each time the probe after a rest fails. A quota near
 *           |  its end rests it until the reset. When a rest ends, the
 *           |  next query is the probe; a good answer clears it all
 *           |  and says so on the bus (search.engine.back).
 *  Note     |  Rests and notes are kept in core.settings (search.health)
 *           |  so a restart does not undo a 24-hour rest.
 * ------------------------------------------------------------------
 */

import type { WebEngineId, WebRestReason } from '@nvx/contracts';
import type { SettingsStore } from '../settings';

export const HEALTH_SETTING = 'search.health';

export const REST_MS = {
  captcha: 24 * 3_600_000,
  key: 30 * 60_000,
  parse: 30 * 60_000,
  missesBase: 5 * 60_000,
  missesMax: 60 * 60_000,
  /** A 429 that named no Retry-After. */
  rateDefault: 60_000,
} as const;

export const MISSES_TO_REST = 3;

export interface Rest {
  until: number;
  reason: WebRestReason;
  /** A Health note in words. */
  note: string | null;
}

interface Saved {
  rests: Partial<Record<WebEngineId, Rest>>;
  notes: Partial<Record<WebEngineId, string>>;
}

export interface HealthDeps {
  now?: () => number;
  settings?: SettingsStore;
  /** search.engine.rested and search.engine.back on the bus. */
  publish?: (
    topic: 'search.engine.rested' | 'search.engine.back',
    payload: { engine: WebEngineId; until?: string; reason?: WebRestReason },
  ) => void;
}

export class EngineHealth {
  private rests = new Map<WebEngineId, Rest>();
  private notes = new Map<WebEngineId, string>();
  private misses = new Map<WebEngineId, number>();
  /** How many rests for misses in a row (the probe after each failed): the next is longer. */
  private streak = new Map<WebEngineId, number>();
  /** A rest ended and the next query is its probe. */
  private probing = new Set<WebEngineId>();
  private loaded: Promise<void> | null = null;
  private readonly now: () => number;

  constructor(private readonly deps: HealthDeps = {}) {
    this.now = deps.now ?? Date.now;
  }

  /** Read what an earlier run of Core saved (once). */
  load(): Promise<void> {
    this.loaded ??= (async () => {
      const saved = await this.deps.settings?.get<Saved>(HEALTH_SETTING).catch(() => undefined);
      for (const [id, r] of Object.entries(saved?.rests ?? {}))
        if (r && r.until > this.now()) this.rests.set(id as WebEngineId, r);
      for (const [id, n] of Object.entries(saved?.notes ?? {})) if (n) this.notes.set(id as WebEngineId, n);
    })();
    return this.loaded;
  }

  private save(): void {
    if (!this.deps.settings) return;
    const value: Saved = { rests: Object.fromEntries(this.rests), notes: Object.fromEntries(this.notes) };
    void this.deps.settings.set(HEALTH_SETTING, value).catch(() => undefined);
  }

  /** The rest in force, or undefined. A rest that has ended makes the next query a probe. */
  restOf(id: WebEngineId): Rest | undefined {
    const r = this.rests.get(id);
    if (!r) return undefined;
    if (r.until <= this.now()) {
      this.rests.delete(id);
      this.probing.add(id);
      this.save();
      return undefined;
    }
    return r;
  }

  noteOf(id: WebEngineId): string | null {
    return this.notes.get(id) ?? null;
  }

  rest(id: WebEngineId, reason: WebRestReason, ms: number, note: string | null = null): Rest {
    const r: Rest = { until: this.now() + Math.max(0, ms), reason, note };
    this.rests.set(id, r);
    this.misses.delete(id);
    this.probing.delete(id);
    if (reason === 'parse' && note) this.notes.set(id, note);
    this.save();
    this.deps.publish?.('search.engine.rested', {
      engine: id,
      until: new Date(r.until).toISOString(),
      reason,
    });
    return r;
  }

  /** It answered well: misses, streak and any note clear; a probe that passed says the engine is back. */
  ok(id: WebEngineId): void {
    this.misses.delete(id);
    this.streak.delete(id);
    const wasOut = this.probing.delete(id);
    const hadNote = this.notes.delete(id);
    if (hadNote) this.save();
    if (wasOut) this.deps.publish?.('search.engine.back', { engine: id });
  }

  /** A timeout, a server error, a dropped connection. Three straight rest it; a failed probe rests it longer. */
  miss(id: WebEngineId, _why: string): Rest | null {
    if (this.probing.has(id)) return this.restForMisses(id);
    const n = (this.misses.get(id) ?? 0) + 1;
    this.misses.set(id, n);
    return n >= MISSES_TO_REST ? this.restForMisses(id) : null;
  }

  private restForMisses(id: WebEngineId): Rest {
    const s = this.streak.get(id) ?? 0;
    this.streak.set(id, s + 1);
    const ms = Math.min(REST_MS.missesMax, REST_MS.missesBase * 2 ** s);
    return this.rest(id, 'misses', ms, null);
  }

  /** Everything at once, for Settings. */
  snapshot(id: WebEngineId): { rest: Rest | undefined; note: string | null } {
    return { rest: this.restOf(id), note: this.noteOf(id) };
  }
}
