/**
 * ------------------------------------------------------------------
 *  Title    |  Skill storage: skills, sightings and patches
 *  Ref      |  M13a · migration 0100 · spec M13a
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Keep the runs a person said went well, as described,
 *           |  the skills proposed from them, and the patches an
 *           |  agent proposed to a published skill.
 *  How      |  PgSkillStore in Postgres (core.skills,
 *           |  core.skill_sightings, core.skill_patches),
 *           |  MemorySkillStore for tests; one contract. A skill write
 *           |  can name the revision it expects: the store says no
 *           |  when the skill moved on, so a patch is never applied to
 *           |  text it did not read.
 *  Note     |  What is stored are words about a task (a label, steps,
 *           |  tools), never a transcript, and only after the secret
 *           |  cleaner has been over them (skills/service.ts).
 * ------------------------------------------------------------------
 */

import type { Skill, SkillBody, SkillPatch, SkillState } from '@nvx/contracts';
import type { Sql } from 'postgres';
import { pgSafe } from '../db/json';

/** A skill as kept: the outward shape without the count of waiting patches, plus the few words about its task. */
export type StoredSkill = Omit<Skill, 'pending_patches'> & { label: string };

export interface Sighting extends SkillBody {
  id: string;
  notebook_id: string;
  run_id: string;
  reason: 'rated_well';
  /** A few words about the task. */
  label: string;
  described_by: 'model' | 'code';
  skill_id: string | null;
  created_at: string;
}

export interface SkillStore {
  skills(ws: string, q?: { notebookId?: string; state?: SkillState }): Promise<StoredSkill[]>;
  skill(ws: string, id: string): Promise<StoredSkill | null>;
  /** Insert, or update when `expectRev` is given and still the stored revision. False: it moved on (or is gone). */
  putSkill(ws: string, s: StoredSkill, expectRev?: number): Promise<boolean>;
  removeSkill(ws: string, id: string): Promise<boolean>;
  /** An agent read it. */
  touch(ws: string, id: string, at: string): Promise<void>;

  /** Newest first. */
  sightings(ws: string, notebookId: string, limit: number): Promise<Sighting[]>;
  sightingOfRun(ws: string, runId: string): Promise<Sighting | null>;
  /** False when the run already has one (a run counts once). */
  putSighting(ws: string, s: Sighting): Promise<boolean>;
  linkSighting(ws: string, id: string, skillId: string): Promise<void>;

  patches(skillId: string, state?: SkillPatch['state']): Promise<SkillPatch[]>;
  patch(id: string): Promise<SkillPatch | null>;
  putPatch(p: SkillPatch): Promise<void>;
  /** Waiting patches per skill. */
  pending(ws: string, notebookId?: string): Promise<Map<string, number>>;
}

const clone = <T>(v: T): T => structuredClone(v);
const newest = <T extends { created_at: string }>(a: T, b: T) => b.created_at.localeCompare(a.created_at);

export class MemorySkillStore implements SkillStore {
  private readonly s = new Map<string, StoredSkill & { ws: string }>();
  private readonly g = new Map<string, Sighting & { ws: string }>();
  private readonly p = new Map<string, SkillPatch>();

  async skills(ws: string, q: { notebookId?: string; state?: SkillState } = {}) {
    return [...this.s.values()]
      .filter(
        (r) =>
          r.ws === ws &&
          (!q.notebookId || r.notebook_id === q.notebookId) &&
          (!q.state || r.state === q.state),
      )
      .sort(newest)
      .map(({ ws: _w, ...r }) => clone(r));
  }
  async skill(ws: string, id: string) {
    const r = this.s.get(id);
    if (!r || r.ws !== ws) return null;
    const { ws: _w, ...rest } = r;
    return clone(rest);
  }
  async putSkill(ws: string, s: StoredSkill, expectRev?: number) {
    const cur = this.s.get(s.id);
    if (expectRev !== undefined && (!cur || cur.ws !== ws || cur.rev !== expectRev)) return false;
    this.s.set(s.id, { ...clone(s), ws });
    return true;
  }
  async removeSkill(ws: string, id: string) {
    const r = this.s.get(id);
    if (!r || r.ws !== ws) return false;
    this.s.delete(id);
    for (const [pid, p] of this.p) if (p.skill_id === id) this.p.delete(pid);
    for (const g of this.g.values()) if (g.skill_id === id) g.skill_id = null;
    return true;
  }
  async touch(ws: string, id: string, at: string) {
    const r = this.s.get(id);
    if (r && r.ws === ws) r.last_used_at = at;
  }

  async sightings(ws: string, notebookId: string, limit: number) {
    return [...this.g.values()]
      .filter((r) => r.ws === ws && r.notebook_id === notebookId)
      .sort(newest)
      .slice(0, limit)
      .map(({ ws: _w, ...r }) => clone(r));
  }
  async sightingOfRun(ws: string, runId: string) {
    for (const r of this.g.values())
      if (r.ws === ws && r.run_id === runId) {
        const { ws: _w, ...rest } = r;
        return clone(rest);
      }
    return null;
  }
  async putSighting(ws: string, s: Sighting) {
    for (const r of this.g.values()) if (r.run_id === s.run_id) return false;
    this.g.set(s.id, { ...clone(s), ws });
    return true;
  }
  async linkSighting(ws: string, id: string, skillId: string) {
    const r = this.g.get(id);
    if (r && r.ws === ws) r.skill_id = skillId;
  }

  async patches(skillId: string, state?: SkillPatch['state']) {
    return [...this.p.values()]
      .filter((p) => p.skill_id === skillId && (!state || p.state === state))
      .sort(newest)
      .map(clone);
  }
  async patch(id: string) {
    const p = this.p.get(id);
    return p ? clone(p) : null;
  }
  async putPatch(p: SkillPatch) {
    this.p.set(p.id, clone(p));
  }
  async pending(ws: string, notebookId?: string) {
    const out = new Map<string, number>();
    for (const p of this.p.values()) {
      if (p.state !== 'pending') continue;
      const s = this.s.get(p.skill_id);
      if (!s || s.ws !== ws || (notebookId && s.notebook_id !== notebookId)) continue;
      out.set(p.skill_id, (out.get(p.skill_id) ?? 0) + 1);
    }
    return out;
  }
}

/* ---- Postgres ------------------------------------------------------------------------ */

interface SkillRow {
  id: string;
  notebook_id: string;
  name: string;
  label: string;
  steps: string[];
  tools: string[];
  checks: string[];
  state: SkillState;
  rev: number;
  edited: boolean;
  runs: string[];
  created_at: Date;
  published_at: Date | null;
  last_used_at: Date | null;
  updated_at: Date;
}
interface SightingRow {
  id: string;
  notebook_id: string;
  run_id: string;
  reason: 'rated_well';
  label: string;
  steps: string[];
  tools: string[];
  checks: string[];
  described_by: 'model' | 'code';
  skill_id: string | null;
  created_at: Date;
}
interface PatchRow {
  id: string;
  skill_id: string;
  base_rev: number;
  old_text: string;
  new_text: string;
  run_id: string | null;
  state: SkillPatch['state'];
  cleaned: boolean;
  created_at: Date;
  decided_at: Date | null;
}

const iso = (d: Date | string | null) => (d === null ? null : new Date(d).toISOString());
const isoNow = (d: Date | string) => new Date(d).toISOString();

const skillOf = (r: SkillRow): StoredSkill => ({
  id: r.id,
  notebook_id: r.notebook_id,
  name: r.name,
  label: r.label,
  steps: r.steps,
  tools: r.tools ?? [],
  checks: r.checks ?? [],
  state: r.state,
  rev: r.rev,
  edited: r.edited,
  runs: r.runs ?? [],
  created_at: isoNow(r.created_at),
  published_at: iso(r.published_at),
  last_used_at: iso(r.last_used_at),
  updated_at: isoNow(r.updated_at),
});
const sightingOf = (r: SightingRow): Sighting => ({
  id: r.id,
  notebook_id: r.notebook_id,
  run_id: r.run_id,
  reason: r.reason,
  label: r.label,
  steps: r.steps,
  tools: r.tools ?? [],
  checks: r.checks ?? [],
  described_by: r.described_by,
  skill_id: r.skill_id,
  created_at: isoNow(r.created_at),
});
const patchOf = (r: PatchRow): SkillPatch => ({
  id: r.id,
  skill_id: r.skill_id,
  base_rev: r.base_rev,
  old: r.old_text,
  new: r.new_text,
  run_id: r.run_id,
  state: r.state,
  cleaned: r.cleaned,
  created_at: isoNow(r.created_at),
  decided_at: iso(r.decided_at),
});

export class PgSkillStore implements SkillStore {
  constructor(private readonly sql: Sql) {}

  async skills(ws: string, q: { notebookId?: string; state?: SkillState } = {}) {
    const nb = q.notebookId ?? null;
    const st = q.state ?? null;
    const rows = await this.sql<SkillRow[]>`
      select * from core.skills
      where workspace_id = ${ws}
        and (${nb}::text is null or notebook_id = ${nb})
        and (${st}::text is null or state = ${st})
      order by created_at desc, id`;
    return rows.map(skillOf);
  }
  async skill(ws: string, id: string) {
    const rows = await this.sql<
      SkillRow[]
    >`select * from core.skills where workspace_id = ${ws} and id = ${id}`;
    return rows[0] ? skillOf(rows[0]) : null;
  }
  async putSkill(ws: string, s: StoredSkill, expectRev?: number) {
    if (expectRev !== undefined) {
      const done = await this.sql`
        update core.skills set name = ${s.name}, label = ${s.label}, steps = ${this.sql.json(pgSafe(s.steps))},
          tools = ${s.tools}, checks = ${this.sql.json(pgSafe(s.checks))}, state = ${s.state}, rev = ${s.rev},
          edited = ${s.edited}, runs = ${s.runs}, published_at = ${s.published_at},
          last_used_at = ${s.last_used_at}, updated_at = ${s.updated_at}
        where workspace_id = ${ws} and id = ${s.id} and rev = ${expectRev}
        returning id`;
      return done.length > 0;
    }
    await this.sql`
      insert into core.skills
        (id, workspace_id, notebook_id, name, label, steps, tools, checks, state, rev, edited, runs,
         created_at, published_at, last_used_at, updated_at)
      values (${s.id}, ${ws}, ${s.notebook_id}, ${s.name}, ${s.label}, ${this.sql.json(pgSafe(s.steps))},
              ${s.tools}, ${this.sql.json(pgSafe(s.checks))}, ${s.state}, ${s.rev}, ${s.edited}, ${s.runs},
              ${s.created_at}, ${s.published_at}, ${s.last_used_at}, ${s.updated_at})
      on conflict (id) do update set name = excluded.name, label = excluded.label, steps = excluded.steps,
        tools = excluded.tools, checks = excluded.checks, state = excluded.state, rev = excluded.rev,
        edited = excluded.edited, runs = excluded.runs, published_at = excluded.published_at,
        last_used_at = excluded.last_used_at, updated_at = excluded.updated_at`;
    return true;
  }
  async removeSkill(ws: string, id: string) {
    const r = await this.sql`delete from core.skills where workspace_id = ${ws} and id = ${id} returning id`;
    return r.length > 0;
  }
  async touch(ws: string, id: string, at: string) {
    await this.sql`update core.skills set last_used_at = ${at} where workspace_id = ${ws} and id = ${id}`;
  }

  async sightings(ws: string, notebookId: string, limit: number) {
    const rows = await this.sql<SightingRow[]>`
      select * from core.skill_sightings where workspace_id = ${ws} and notebook_id = ${notebookId}
      order by created_at desc, id limit ${limit}`;
    return rows.map(sightingOf);
  }
  async sightingOfRun(ws: string, runId: string) {
    const rows = await this.sql<SightingRow[]>`
      select * from core.skill_sightings where workspace_id = ${ws} and run_id = ${runId}`;
    return rows[0] ? sightingOf(rows[0]) : null;
  }
  async putSighting(ws: string, s: Sighting) {
    const r = await this.sql`
      insert into core.skill_sightings
        (id, workspace_id, notebook_id, run_id, reason, label, steps, tools, checks, described_by, skill_id, created_at)
      values (${s.id}, ${ws}, ${s.notebook_id}, ${s.run_id}, ${s.reason}, ${s.label},
              ${this.sql.json(pgSafe(s.steps))}, ${s.tools}, ${this.sql.json(pgSafe(s.checks))},
              ${s.described_by}, ${s.skill_id}, ${s.created_at})
      on conflict (run_id) do nothing returning id`;
    return r.length > 0;
  }
  async linkSighting(ws: string, id: string, skillId: string) {
    await this.sql`
      update core.skill_sightings set skill_id = ${skillId} where workspace_id = ${ws} and id = ${id}`;
  }

  async patches(skillId: string, state?: SkillPatch['state']) {
    const st = state ?? null;
    const rows = await this.sql<PatchRow[]>`
      select * from core.skill_patches
      where skill_id = ${skillId} and (${st}::text is null or state = ${st})
      order by created_at desc, id`;
    return rows.map(patchOf);
  }
  async patch(id: string) {
    const rows = await this.sql<PatchRow[]>`select * from core.skill_patches where id = ${id}`;
    return rows[0] ? patchOf(rows[0]) : null;
  }
  async putPatch(p: SkillPatch) {
    await this.sql`
      insert into core.skill_patches
        (id, skill_id, base_rev, old_text, new_text, run_id, state, cleaned, created_at, decided_at)
      values (${p.id}, ${p.skill_id}, ${p.base_rev}, ${p.old}, ${p.new}, ${p.run_id}, ${p.state}, ${p.cleaned},
              ${p.created_at}, ${p.decided_at})
      on conflict (id) do update set state = excluded.state, decided_at = excluded.decided_at`;
  }
  async pending(ws: string, notebookId?: string) {
    const nb = notebookId ?? null;
    const rows = await this.sql<{ skill_id: string; n: number }[]>`
      select p.skill_id, count(*)::int as n
      from core.skill_patches p join core.skills s on s.id = p.skill_id
      where p.state = 'pending' and s.workspace_id = ${ws} and (${nb}::text is null or s.notebook_id = ${nb})
      group by p.skill_id`;
    return new Map(rows.map((r) => [r.skill_id, r.n]));
  }
}
