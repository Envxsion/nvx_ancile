/**
 * ------------------------------------------------------------------
 *  Title    |  Project facts: the ledger that proposes lessons
 *  Ref      |  RF1b · migration 0077 · efficiency/facts.ts
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Keep what threads found out about a notebook's
 *           |  project, hand a fact to the memory module once three
 *           |  threads confirm it, and say which lessons may reach a
 *           |  model.
 *  How      |  `observe` folds one sighting and, when the fact is
 *           |  ready, builds a capture candidate and gives it to
 *           |  MemoryService.consider: Auto applies it with Undo,
 *           |  Balanced and Manual propose it, and a fact from
 *           |  outside content (`outside`) is proposed in every tier
 *           |  (`proposeOnly`). Nothing here writes memory. `hidden`
 *           |  lists the lessons memory must leave out of a request
 *           |  for now (not yet applying in 40% of 4 threads, or
 *           |  retired). A private notebook's facts stay on this
 *           |  computer: the ledger never calls a model.
 *  Note     |  Facts are command strings and paths, screened for
 *           |  anything that looks like a secret (facts.ts
 *           |  usableCommand). core.project_facts is deleted with
 *           |  its notebook.
 * ------------------------------------------------------------------
 */

import type { Sql } from 'postgres';
import type { CaptureCandidate } from '../memory/capture';
import type { NotebookInfo } from '../memory/service';
import {
  cited,
  claimKey,
  commandFact,
  commandFactKey,
  type FactDoc,
  type Observation,
  observe,
  reachesModel,
  ready,
  usableCommand,
} from './facts';

export interface FactStore {
  all(notebookId: string): Promise<FactDoc[]>;
  get(notebookId: string, key: string): Promise<FactDoc | null>;
  save(notebookId: string, doc: FactDoc): Promise<void>;
}

export class MemoryFactStore implements FactStore {
  readonly rows = new Map<string, Map<string, FactDoc>>();
  async all(n: string) {
    return structuredClone([...(this.rows.get(n)?.values() ?? [])]);
  }
  async get(n: string, key: string) {
    const d = this.rows.get(n)?.get(key);
    return d ? structuredClone(d) : null;
  }
  async save(n: string, doc: FactDoc) {
    const m = this.rows.get(n) ?? new Map<string, FactDoc>();
    m.set(doc.key, structuredClone(doc));
    this.rows.set(n, m);
  }
}

export class PgFactStore implements FactStore {
  constructor(private readonly sql: Sql) {}
  async all(n: string) {
    const rows = await this.sql<
      { doc: FactDoc }[]
    >`select doc from core.project_facts where notebook_id = ${n}`;
    return rows.map((r) => r.doc);
  }
  async get(n: string, key: string) {
    const [r] = await this.sql<{ doc: FactDoc }[]>`
      select doc from core.project_facts where notebook_id = ${n} and fact_key = ${key}`;
    return r?.doc ?? null;
  }
  async save(n: string, doc: FactDoc) {
    await this.sql`
      insert into core.project_facts (notebook_id, fact_key, doc) values (${n}, ${doc.key}, ${this.sql.json(doc as never)})
      on conflict (notebook_id, fact_key) do update set doc = excluded.doc, updated_at = now()`;
  }
}

/** The part of MemoryService the ledger uses. */
export interface LessonSink {
  consider(c: CaptureCandidate, opts?: { notebook?: NotebookInfo | null }): Promise<{ id: string } | null>;
}

export interface FactLedgerDeps {
  store: FactStore;
  memory: LessonSink;
  notebook: (id: string) => Promise<NotebookInfo | null>;
  /** Settings › Models › Spend and limits: off, nothing is counted or proposed. Absent: on. */
  enabled?: () => Promise<boolean>;
}

export class FactLedger {
  constructor(private readonly deps: FactLedgerDeps) {}

  /** A command a thread ran: it held (exit 0) or it did not. Returns whether a lesson was handed to memory. */
  async command(q: {
    notebookId: string;
    threadId: string;
    command: string;
    ok: boolean;
    files?: string[];
    outside?: boolean;
  }): Promise<boolean> {
    const cmd = usableCommand(q.command);
    if (!cmd) return false;
    return this.observe(q.notebookId, commandFactKey(cmd), () => commandFact(cmd), {
      thread: q.threadId,
      verdict: q.ok ? 'held' : 'contradicted',
      ...(q.files && { files: q.files }),
      ...(q.outside && { outside: true }),
    });
  }

  async observe(notebookId: string, key: string, make: () => FactDoc, o: Observation): Promise<boolean> {
    if (this.deps.enabled && !(await this.deps.enabled().catch(() => true))) return false;
    const before = (await this.deps.store.get(notebookId, key)) ?? make();
    let doc = observe(before, o);
    let handed = false;
    if (ready(doc)) {
      const proposal = await this.propose(notebookId, doc);
      if (proposal) {
        doc = { ...doc, status: 'proposed', proposal_id: proposal };
        handed = true;
      }
    }
    await this.deps.store.save(notebookId, doc);
    return handed;
  }

  private async propose(notebookId: string, d: FactDoc): Promise<string | null> {
    const nb = await this.deps.notebook(notebookId).catch(() => null);
    if (!nb) return null;
    const threads = cited(d);
    const c: CaptureCandidate = {
      kind: 'project_finding',
      targetPath: `PROJECTS/${nb.slug}.md`,
      section: d.kind === 'command' ? 'Commands' : 'Environment',
      text: d.claim,
      confidence: 0.9,
      evidence: threads.map((t) => ({ threadId: t })),
      // A tool's own result, not the person's words; outside content can only ever be proposed.
      provenance: d.outside ? 'source_content' : 'run_outcome',
      verified: d.check.kind !== 'none',
      note: `Held in ${Object.values(d.threads).filter((s) => s.verdict === 'held').length} threads. Check: ${
        d.check.command ? `run \`${d.check.command}\` again` : 'none'
      }.`,
      autoTierOnly: true,
      ...(d.outside && { proposeOnly: true }),
    };
    const p = await this.deps.memory.consider(c, { notebook: nb }).catch(() => null);
    return p?.id ?? null;
  }

  /** The claims memory must leave out of a request now: retired, or not yet applying often enough. */
  async hidden(notebookId: string | null): Promise<Set<string>> {
    const out = new Set<string>();
    if (!notebookId) return out;
    for (const d of await this.deps.store.all(notebookId).catch(() => [])) {
      if (d.status === 'watching') continue;
      if (!reachesModel(d)) out.add(claimKey(d.claim));
    }
    return out;
  }
}
