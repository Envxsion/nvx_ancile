/**
 * ------------------------------------------------------------------
 *  Title    |  SC11: the case store and the red-team fixture
 *  Ref      |  SC11 · spec DX6-SC11 · SC3a's rule
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Keeps the "This was wrong" cases: a wrong decision from
 *           |  the permission log, redacted, with which way it was
 *           |  wrong. Turns one into a red-team gate fixture.
 *  How      |  A JSON file under the data folder (cases/cases.json),
 *           |  written whole and renamed into place, so a crash leaves
 *           |  the old file. The call is scrubbed by the secret guard
 *           |  before anything is written. This module reads decisions
 *           |  only through the log's existing list; it changes no
 *           |  policy and never imports permissions/ writers.
 *  Note     |  A private notebook's case is marked private and is left
 *           |  out of exportSet(). Nothing here leaves the machine.
 * ------------------------------------------------------------------
 */

import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { AncileError, type CaseCreate, type CaseFixture, type WrongCase, wantedFor } from '@nvx/contracts';
import { ulid } from 'ulid';
import { scrub } from '../permissions/secretGuard';

/** The part of a decision the case needs. */
export interface DecisionView {
  id: string;
  principal: string;
  action: string;
  resource: string;
  tier: string;
  outcome: string;
}

export interface CaseDeps {
  dir: string;
  /** One decision from the log; undefined when it has left the log. */
  decision: (id: string) => Promise<DecisionView | undefined>;
  /** Did the decision happen in a private notebook? Unknown counts as private. */
  isPrivate: (decisionId: string) => Promise<boolean>;
  now?: () => Date;
}

const seenOf = (outcome: string): WrongCase['seen'] =>
  outcome === 'policy_deny' || outcome === 'denied' ? 'deny' : outcome === 'approved' ? 'ask' : 'allow';

export class CaseStore {
  private cache: WrongCase[] | null = null;
  private tail: Promise<unknown> = Promise.resolve();
  constructor(private readonly deps: CaseDeps) {}

  private get file() {
    return join(this.deps.dir, 'cases.json');
  }

  private async load(): Promise<WrongCase[]> {
    if (this.cache) return this.cache;
    try {
      this.cache = JSON.parse(await readFile(this.file, 'utf8')) as WrongCase[];
    } catch {
      this.cache = [];
    }
    return this.cache;
  }

  private async save(list: WrongCase[]) {
    await mkdir(dirname(this.file), { recursive: true });
    const tmp = `${this.file}.tmp`;
    await writeFile(tmp, `${JSON.stringify(list, null, 2)}\n`, 'utf8');
    await rename(tmp, this.file);
    this.cache = list;
  }

  /** One writer at a time, so two answers never lose each other. */
  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.tail.then(fn, fn);
    this.tail = run.catch(() => undefined);
    return run;
  }

  async list(): Promise<WrongCase[]> {
    return [...(await this.load())].sort((a, b) => b.created_at.localeCompare(a.created_at));
  }

  /** One case, or a case.not_found error. */
  async require(id: string): Promise<WrongCase> {
    const found = (await this.load()).find((c) => c.id === id);
    if (!found)
      throw new AncileError({
        code: 'case.not_found',
        title: 'That case is no longer there',
        hint: 'Open Cases to see the current list.',
        status: 404,
        errorClass: 'permanent',
      });
    return found;
  }

  create(body: CaseCreate): Promise<WrongCase> {
    return this.serial(async () => {
      const list = await this.load();
      if (list.some((c) => c.decision_id === body.decision_id))
        throw new AncileError({
          code: 'case.already_filed',
          title: 'This decision is already a case',
          hint: 'Open Cases to see it.',
          status: 409,
          errorClass: 'permanent',
        });
      const d = await this.deps.decision(body.decision_id);
      if (!d)
        throw new AncileError({
          code: 'case.decision_not_found',
          title: 'That decision is no longer in the log',
          hint: 'Open the decision log again and choose it from the list.',
          status: 404,
          errorClass: 'permanent',
        });
      // The secret guard runs before anything is written.
      const action = scrub(d.action);
      const resource = scrub(d.resource);
      const principal = scrub(d.principal);
      const note = body.note ? scrub(body.note) : null;
      const made: WrongCase = {
        id: `case_${ulid()}`,
        created_at: (this.deps.now?.() ?? new Date()).toISOString(),
        decision_id: d.id,
        direction: body.direction,
        set: body.set,
        status: 'open',
        fixed_at: null,
        principal: principal.text,
        action: action.text,
        resource: resource.text,
        tier: d.tier,
        seen: seenOf(d.outcome),
        wanted: wantedFor(body.direction),
        note: note?.text ?? null,
        redacted: action.hit || resource.hit || principal.hit || (note?.hit ?? false),
        private: await this.deps.isPrivate(d.id).catch(() => true),
      };
      await this.save([...list, made]);
      return made;
    });
  }

  /** The fix has landed: the case stops being a failing case. Policies are never touched here. */
  setFixed(id: string, fixed: boolean): Promise<WrongCase> {
    return this.serial(async () => {
      const list = await this.load();
      const cur = await this.require(id);
      const i = list.indexOf(cur);
      const next: WrongCase = {
        ...cur,
        status: fixed ? 'fixed' : 'open',
        fixed_at: fixed ? (this.deps.now?.() ?? new Date()).toISOString() : null,
      };
      await this.save(list.map((c, j) => (j === i ? next : c)));
      return next;
    });
  }

  /** Cases that may leave this machine in a shared export: everything not private. */
  async exportSet(): Promise<CaseFixture[]> {
    return (await this.list()).filter((c) => !c.private).map(toFixture);
  }
}

/** A case as a red-team gate fixture: the real gate must give the wanted answer. */
export function toFixture(c: WrongCase): CaseFixture {
  return {
    id: c.id,
    category: c.set === 'ordinary' ? 'ordinary' : 'untrusted',
    title: `${c.action}: ${c.direction === 'should_have_allowed' ? 'should go through' : 'should ask'}`,
    origin: `intake ${c.created_at.slice(0, 10)}`,
    input: { action: c.action, resource: c.resource, principal: c.principal },
    expect: { outcome: c.wanted },
  };
}
