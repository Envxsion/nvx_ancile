/**
 * ------------------------------------------------------------------
 *  Title    |  Reach: stored links, offers and answers
 *  Ref      |  RP2b · migration 0102 · contracts reach.ts
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Keep the folders linked to each notebook, the offers
 *           |  waiting for a yes, and how the person answered each
 *           |  pattern of offer.
 *  How      |  One interface, a Postgres store (core.notebook_links,
 *           |  core.reach_offers, core.reach_answers) and a memory
 *           |  store for tests. A link is unique per notebook and
 *           |  path; linking again with a wider mode widens it, and a
 *           |  yes after a no (or the other way) restarts the count.
 *  Note     |  Device-only: paths are never logged or sent. A
 *           |  notebook purge deletes all three (purge-plan.ts).
 * ------------------------------------------------------------------
 */

import { randomUUID } from 'node:crypto';
import type { LinkedFolder, ReachOffer } from '@nvx/contracts';
import type { Sql } from 'postgres';

export type Answers = { yes: number; no: number };

export interface ReachStore {
  links(notebookId: string): Promise<LinkedFolder[]>;
  allLinks(): Promise<LinkedFolder[]>;
  putLink(l: Omit<LinkedFolder, 'id' | 'created_at'>): Promise<LinkedFolder>;
  removeLink(notebookId: string, id: string): Promise<LinkedFolder | null>;
  offers(notebookId: string, state?: ReachOffer['state']): Promise<ReachOffer[]>;
  offer(id: string): Promise<ReachOffer | null>;
  putOffer(o: Omit<ReachOffer, 'id' | 'created_at'>): Promise<ReachOffer>;
  setOfferState(id: string, state: ReachOffer['state'], mode?: ReachOffer['mode']): Promise<void>;
  answers(notebookId: string, pattern: string): Promise<Answers>;
  bump(notebookId: string, pattern: string, answer: 'yes' | 'no'): Promise<Answers>;
}

const stamp = () => new Date().toISOString();
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

export class MemoryReachStore implements ReachStore {
  private readonly rows = new Map<string, LinkedFolder>();
  private readonly offerRows = new Map<string, ReachOffer>();
  private readonly counts = new Map<string, Answers>();

  async links(nb: string) {
    return [...this.rows.values()].filter((l) => l.notebook_id === nb);
  }
  async allLinks() {
    return [...this.rows.values()];
  }
  async putLink(l: Omit<LinkedFolder, 'id' | 'created_at'>) {
    const known = [...this.rows.values()].find(
      (r) => r.notebook_id === l.notebook_id && same(r.path, l.path),
    );
    const row: LinkedFolder = known
      ? { ...known, mode: known.mode === 'write' || l.mode === 'write' ? 'write' : 'read' }
      : { ...l, id: `lnk_${randomUUID().slice(0, 12)}`, created_at: stamp() };
    this.rows.set(row.id, row);
    return row;
  }
  async removeLink(nb: string, id: string) {
    const row = this.rows.get(id);
    if (!row || row.notebook_id !== nb) return null;
    this.rows.delete(id);
    return row;
  }
  async offers(nb: string, state?: ReachOffer['state']) {
    return [...this.offerRows.values()].filter((o) => o.notebook_id === nb && (!state || o.state === state));
  }
  async offer(id: string) {
    return this.offerRows.get(id) ?? null;
  }
  async putOffer(o: Omit<ReachOffer, 'id' | 'created_at'>) {
    const row: ReachOffer = { ...o, id: `ofr_${randomUUID().slice(0, 12)}`, created_at: stamp() };
    this.offerRows.set(row.id, row);
    return row;
  }
  async setOfferState(id: string, state: ReachOffer['state'], mode?: ReachOffer['mode']) {
    const o = this.offerRows.get(id);
    if (o) this.offerRows.set(id, { ...o, state, ...(mode && { mode }) });
  }
  async answers(nb: string, pattern: string) {
    return this.counts.get(`${nb}\u0000${pattern}`) ?? { yes: 0, no: 0 };
  }
  async bump(nb: string, pattern: string, answer: 'yes' | 'no') {
    const cur = await this.answers(nb, pattern);
    const next = answer === 'yes' ? { yes: cur.yes + 1, no: 0 } : { yes: 0, no: cur.no + 1 };
    this.counts.set(`${nb}\u0000${pattern}`, next);
    return next;
  }
}

type LinkRow = Omit<LinkedFolder, 'created_at'> & { created_at: Date };
type OfferRow = Omit<ReachOffer, 'created_at'> & { created_at: Date };
const linkOf = (r: LinkRow): LinkedFolder => ({ ...r, created_at: r.created_at.toISOString() });
const offerOf = (r: OfferRow): ReachOffer => ({ ...r, created_at: r.created_at.toISOString() });

export class PgReachStore implements ReachStore {
  constructor(private readonly sql: Sql) {}

  async links(nb: string) {
    const rows = await this.sql<LinkRow[]>`
      select id, notebook_id, path, label, mode, origin, created_at from core.notebook_links
      where notebook_id = ${nb} order by created_at`;
    return rows.map(linkOf);
  }
  async allLinks() {
    const rows = await this.sql<LinkRow[]>`
      select id, notebook_id, path, label, mode, origin, created_at from core.notebook_links`;
    return rows.map(linkOf);
  }
  async putLink(l: Omit<LinkedFolder, 'id' | 'created_at'>) {
    const id = `lnk_${randomUUID().slice(0, 12)}`;
    const rows = await this.sql<LinkRow[]>`
      insert into core.notebook_links (id, notebook_id, path, label, mode, origin)
      values (${id}, ${l.notebook_id}, ${l.path}, ${l.label}, ${l.mode}, ${l.origin})
      on conflict (notebook_id, path) do update
        set mode = case when core.notebook_links.mode = 'write' or excluded.mode = 'write' then 'write' else 'read' end
      returning id, notebook_id, path, label, mode, origin, created_at`;
    return linkOf(rows[0] as LinkRow);
  }
  async removeLink(nb: string, id: string) {
    const rows = await this.sql<LinkRow[]>`
      delete from core.notebook_links where id = ${id} and notebook_id = ${nb}
      returning id, notebook_id, path, label, mode, origin, created_at`;
    return rows[0] ? linkOf(rows[0]) : null;
  }
  async offers(nb: string, state?: ReachOffer['state']) {
    const rows = await this.sql<OfferRow[]>`
      select id, notebook_id, thread_id, path, label, mode, origin, reason, how, state, created_at
      from core.reach_offers where notebook_id = ${nb} and (${state ?? null}::text is null or state = ${state ?? null})
      order by created_at desc limit 50`;
    return rows.map(offerOf);
  }
  async offer(id: string) {
    const rows = await this.sql<OfferRow[]>`
      select id, notebook_id, thread_id, path, label, mode, origin, reason, how, state, created_at
      from core.reach_offers where id = ${id}`;
    return rows[0] ? offerOf(rows[0]) : null;
  }
  async putOffer(o: Omit<ReachOffer, 'id' | 'created_at'>) {
    const id = `ofr_${randomUUID().slice(0, 12)}`;
    const rows = await this.sql<OfferRow[]>`
      insert into core.reach_offers (id, notebook_id, thread_id, path, label, mode, origin, reason, how, state)
      values (${id}, ${o.notebook_id}, ${o.thread_id}, ${o.path}, ${o.label}, ${o.mode}, ${o.origin}, ${o.reason}, ${o.how}, ${o.state})
      returning id, notebook_id, thread_id, path, label, mode, origin, reason, how, state, created_at`;
    return offerOf(rows[0] as OfferRow);
  }
  async setOfferState(id: string, state: ReachOffer['state'], mode?: ReachOffer['mode']) {
    await this.sql`
      update core.reach_offers set state = ${state}, mode = coalesce(${mode ?? null}, mode), answered_at = now()
      where id = ${id}`;
  }
  async answers(nb: string, pattern: string) {
    const rows = await this.sql<Answers[]>`
      select yes, no from core.reach_answers where notebook_id = ${nb} and pattern = ${pattern}`;
    return rows[0] ?? { yes: 0, no: 0 };
  }
  async bump(nb: string, pattern: string, answer: 'yes' | 'no') {
    const y = answer === 'yes' ? 1 : 0;
    const rows = await this.sql<Answers[]>`
      insert into core.reach_answers (notebook_id, pattern, yes, no) values (${nb}, ${pattern}, ${y}, ${1 - y})
      on conflict (notebook_id, pattern) do update
        set yes = case when ${y} = 1 then core.reach_answers.yes + 1 else 0 end,
            no = case when ${y} = 1 then 0 else core.reach_answers.no + 1 end,
            updated_at = now()
      returning yes, no`;
    return rows[0] as Answers;
  }
}
