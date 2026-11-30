/**
 * ------------------------------------------------------------------
 *  Title    |  Autonomy tiers at rest, and the one resolver
 *  Ref      |  spec R1 · packages/contracts/src/
 *           |  autonomy.ts · docs/permissions.md (Autonomy tiers)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Hold every tier setting (everywhere, every private
 *           |  notebook, each notebook, each thread) and answer
 *           |  autonomyFor({notebookId, threadId}) for every feature
 *           |  that behaves by tier: the gate, approvals, the memory
 *           |  learner, run retries.
 *  How      |  The rows (core.autonomy_tiers, migration 0074) are few,
 *           |  so they are read once at start and kept in memory; a
 *           |  change writes the row first, then the copy. The global
 *           |  tier is the permission preset setting (one home, SK1),
 *           |  told here whenever it changes (setGlobal). for() is
 *           |  synchronous, so the gate can call it on every call.
 *           |  Changing a tier is the person's (OwnerAction): a tier
 *           |  decides what runs unasked.
 *  Note     |  The tier only changes what is automated after every
 *           |  floor, the scope and decide() have had their say.
 *           |  TODO(phase-5): RF1's proposals and clean-up call
 *           |  autonomyFor({notebookId, threadId}) to choose between
 *           |  proposing (Manual, Balanced) and applying with Undo
 *           |  (Auto), as the memory learner does (memory/service.ts).
 * ------------------------------------------------------------------
 */

import {
  AncileError,
  type AutonomyInput,
  type AutonomyResolution,
  type AutonomySettings,
  type AutonomyTier,
  DEFAULT_AUTONOMY,
  resolveAutonomy,
} from '@nvx/contracts';
import type { Sql } from 'postgres';
import { type OwnerAction, requireOwnerAction } from '../http/owner';

export type TierRowScope = 'private' | 'notebook' | 'thread';

export interface TierRow {
  scope: TierRowScope;
  target_id: string;
  tier: AutonomyTier;
}

export interface TierRows {
  list(): Promise<TierRow[]>;
  /** null removes the row (the scope inherits again). */
  set(scope: TierRowScope, targetId: string, tier: AutonomyTier | null): Promise<void>;
}

export class PgTierRows implements TierRows {
  constructor(private readonly sql: Sql) {}

  async list() {
    return this.sql<TierRow[]>`select scope, target_id, tier from core.autonomy_tiers`;
  }

  async set(scope: TierRowScope, targetId: string, tier: AutonomyTier | null) {
    if (tier === null)
      await this.sql`delete from core.autonomy_tiers where scope = ${scope} and target_id = ${targetId}`;
    else
      await this.sql`
        insert into core.autonomy_tiers (scope, target_id, tier) values (${scope}, ${targetId}, ${tier})
        on conflict (scope, target_id) do update set tier = excluded.tier, set_at = now()`;
  }
}

export class MemoryTierRows implements TierRows {
  readonly rows = new Map<string, TierRow>();
  async list() {
    return [...this.rows.values()];
  }
  async set(scope: TierRowScope, targetId: string, tier: AutonomyTier | null) {
    const key = `${scope}:${targetId}`;
    if (tier === null) this.rows.delete(key);
    else this.rows.set(key, { scope, target_id: targetId, tier });
  }
}

/** An id the table's CHECK accepts: letters, digits, `_` and `-`. */
const ID = /^[A-Za-z0-9_-]{1,64}$/;

const invalid = (what: string) =>
  new AncileError({
    code: 'autonomy.tier_invalid',
    title: 'That tier could not be set',
    hint: `${what} Choose Manual, Balanced or Auto, or Inherit.`,
    status: 422,
    errorClass: 'permanent',
  });

export interface AutonomyChange {
  scope: 'global' | TierRowScope;
  target_id: string | null;
  tier: AutonomyTier | null;
}

export class Autonomy {
  private s: AutonomySettings = structuredClone(DEFAULT_AUTONOMY);

  constructor(
    private readonly deps: {
      rows: TierRows;
      /** Told after every change (the bus topic autonomy.changed: ids only). */
      onChanged?: (c: AutonomyChange) => void;
    },
  ) {}

  /** Read the rows. The global tier is set by setGlobal() from the permission preset. */
  async load(global?: AutonomyTier): Promise<void> {
    const rows = await this.deps.rows.list();
    const next: AutonomySettings = {
      global: global ?? this.s.global,
      private: null,
      notebooks: {},
      threads: {},
    };
    for (const r of rows) {
      if (r.scope === 'private') next.private = r.tier;
      else if (r.scope === 'notebook') next.notebooks[r.target_id] = r.tier;
      else next.threads[r.target_id] = r.tier;
    }
    this.s = next;
  }

  /** Every setting, as the Settings screens show them. */
  settings(): AutonomySettings {
    return structuredClone(this.s);
  }

  /** The one resolver: the narrowest setting wins, and it says which scope decided. */
  for(input: AutonomyInput): AutonomyResolution {
    return resolveAutonomy(this.s, input);
  }

  /** The permission preset changed (or was read at start): the global tier follows it. */
  setGlobal(tier: AutonomyTier): void {
    if (this.s.global === tier) return;
    this.s = { ...this.s, global: tier };
    this.deps.onChanged?.({ scope: 'global', target_id: null, tier });
  }

  /**
   * Set or clear (null) the tier for every private notebook, a notebook or a thread. The person's alone: a
   * tier decides what runs unasked, whether it is stricter or looser than the one it replaces.
   */
  async set(
    scope: TierRowScope,
    targetId: string | null,
    tier: AutonomyTier | null,
    owner: OwnerAction | null,
  ): Promise<AutonomySettings> {
    requireOwnerAction(owner, 'A tier can only be set by you.');
    const target = scope === 'private' ? '' : (targetId ?? '');
    if (scope !== 'private' && !ID.test(target)) throw invalid('That notebook or thread is not known.');
    await this.deps.rows.set(scope, target, tier);
    const next = structuredClone(this.s);
    if (scope === 'private') next.private = tier;
    else {
      const map = scope === 'notebook' ? next.notebooks : next.threads;
      if (tier === null) delete map[target];
      else map[target] = tier;
    }
    this.s = next;
    this.deps.onChanged?.({ scope, target_id: scope === 'private' ? null : target, tier });
    return this.settings();
  }

  /** A thread or notebook was purged: its row goes too (no grant is needed to forget a setting). */
  async forget(scope: 'notebook' | 'thread', targetId: string): Promise<void> {
    const map = scope === 'notebook' ? this.s.notebooks : this.s.threads;
    if (!(targetId in map)) return;
    await this.deps.rows.set(scope, targetId, null);
    const next = structuredClone(this.s);
    delete (scope === 'notebook' ? next.notebooks : next.threads)[targetId];
    this.s = next;
  }
}
