/**
 * ------------------------------------------------------------------
 *  Title    |  Prompt library and persona storage
 *  Ref      |  W3 · migration 0097 · spec W3
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Keep what a person saves for reuse: prompts (and the
 *           |  transformations that run on a source) and personas,
 *           |  each for the whole workspace or for one notebook.
 *  How      |  PgPromptStore in Postgres (core.saved_prompts and
 *           |  core.saved_personas), MemoryPromptStore for tests; one
 *           |  contract, one suite against both. A name is unique
 *           |  within its kind and place, compared without case: the
 *           |  store says so with NameTaken, the library turns that
 *           |  into the words a person reads.
 *  Note     |  Nothing a tool, a source or a model wrote is ever put
 *           |  here: only what a person saved by their own request.
 * ------------------------------------------------------------------
 */

import type { Persona, PromptKind, SavedPrompt } from '@nvx/contracts';
import type { Sql } from 'postgres';

/** A second row with the same name in the same kind and place. */
export class NameTaken extends Error {
  constructor(readonly name: string) {
    super(`name taken: ${name}`);
  }
}

export interface PromptQuery {
  kind?: PromptKind;
  /**
   * undefined: every row in the workspace. A notebook id: the workspace's own and that notebook's. null: only
   * the workspace's own (no notebook).
   */
  notebookId?: string | null;
}

export interface PromptStore {
  prompts(ws: string, q?: PromptQuery): Promise<SavedPrompt[]>;
  prompt(ws: string, id: string): Promise<SavedPrompt | null>;
  putPrompt(ws: string, p: SavedPrompt, mode: 'insert' | 'update'): Promise<void>;
  removePrompt(ws: string, id: string): Promise<boolean>;
  /** Transformations switched to run on every new source. */
  applyOnNew(ws: string): Promise<SavedPrompt[]>;

  personas(ws: string, notebookId?: string | null): Promise<Persona[]>;
  persona(ws: string, id: string): Promise<Persona | null>;
  putPersona(ws: string, p: Persona, mode: 'insert' | 'update'): Promise<void>;
  removePersona(ws: string, id: string): Promise<boolean>;
}

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

const byName = <T extends { name: string }>(rows: T[]): T[] =>
  rows.sort((a, b) => a.name.localeCompare(b.name, 'en-GB', { sensitivity: 'base' }));

/** A notebook sees the workspace's own rows and its own. */
const visible = (rowNotebook: string | null, want: string | null | undefined) =>
  want === undefined ? true : rowNotebook === null || rowNotebook === want;

export class MemoryPromptStore implements PromptStore {
  private readonly p = new Map<string, SavedPrompt & { ws: string }>();
  private readonly s = new Map<string, Persona & { ws: string }>();

  async prompts(ws: string, q: PromptQuery = {}) {
    const rows = [...this.p.values()].filter(
      (r) =>
        r.ws === ws &&
        (!q.kind || r.kind === q.kind) &&
        (q.notebookId === null ? r.notebook_id === null : visible(r.notebook_id, q.notebookId)),
    );
    return byName(rows).map(strip);
  }
  async prompt(ws: string, id: string) {
    const r = this.p.get(id);
    return r && r.ws === ws ? strip(r) : null;
  }
  async putPrompt(ws: string, p: SavedPrompt, mode: 'insert' | 'update') {
    for (const r of this.p.values())
      if (
        r.ws === ws &&
        r.id !== p.id &&
        r.kind === p.kind &&
        r.notebook_id === p.notebook_id &&
        same(r.name, p.name)
      )
        throw new NameTaken(p.name);
    if (mode === 'update' && !this.p.has(p.id)) return;
    this.p.set(p.id, { ...structuredClone(p), ws });
  }
  async removePrompt(ws: string, id: string) {
    const r = this.p.get(id);
    return r && r.ws === ws ? this.p.delete(id) : false;
  }
  async applyOnNew(ws: string) {
    return byName(
      [...this.p.values()].filter(
        (r) => r.ws === ws && r.kind === 'transformation' && r.apply_to_new_sources,
      ),
    ).map(strip);
  }

  async personas(ws: string, notebookId?: string | null) {
    const rows = [...this.s.values()].filter(
      (r) =>
        r.ws === ws && (notebookId === null ? r.notebook_id === null : visible(r.notebook_id, notebookId)),
    );
    return byName(rows).map(strip);
  }
  async persona(ws: string, id: string) {
    const r = this.s.get(id);
    return r && r.ws === ws ? strip(r) : null;
  }
  async putPersona(ws: string, p: Persona, mode: 'insert' | 'update') {
    for (const r of this.s.values())
      if (r.ws === ws && r.id !== p.id && r.notebook_id === p.notebook_id && same(r.name, p.name))
        throw new NameTaken(p.name);
    if (mode === 'update' && !this.s.has(p.id)) return;
    this.s.set(p.id, { ...structuredClone(p), ws });
  }
  async removePersona(ws: string, id: string) {
    const r = this.s.get(id);
    return r && r.ws === ws ? this.s.delete(id) : false;
  }
}

function strip<T extends { ws: string }>(r: T): Omit<T, 'ws'> {
  const { ws: _ws, ...rest } = structuredClone(r);
  return rest;
}

interface PromptRow {
  id: string;
  kind: PromptKind;
  name: string;
  body: string;
  notebook_id: string | null;
  model: string | null;
  apply_to_new_sources: boolean;
  variables: string[];
  created_at: Date | string;
  updated_at: Date | string;
}
interface PersonaRow {
  id: string;
  name: string;
  prompt: string;
  notebook_id: string | null;
  model: string | null;
  tool_preset: string | null;
  created_at: Date | string;
  updated_at: Date | string;
}

const iso = (d: Date | string) => new Date(d).toISOString();

const promptOf = (r: PromptRow): SavedPrompt => ({
  id: r.id,
  kind: r.kind,
  name: r.name,
  body: r.body,
  notebook_id: r.notebook_id,
  model: r.model,
  apply_to_new_sources: r.apply_to_new_sources,
  variables: r.variables ?? [],
  created_at: iso(r.created_at),
  updated_at: iso(r.updated_at),
});
const personaOf = (r: PersonaRow): Persona => ({
  id: r.id,
  name: r.name,
  prompt: r.prompt,
  notebook_id: r.notebook_id,
  model: r.model,
  tool_preset: r.tool_preset,
  created_at: iso(r.created_at),
  updated_at: iso(r.updated_at),
});

/** Postgres' unique violation. */
const isUnique = (e: unknown) => (e as { code?: string } | null)?.code === '23505';

export class PgPromptStore implements PromptStore {
  constructor(private readonly sql: Sql) {}

  async prompts(ws: string, q: PromptQuery = {}) {
    const kind = q.kind ?? null;
    const rows = await this.sql<PromptRow[]>`
      select * from core.saved_prompts
      where workspace_id = ${ws}
        and (${kind}::text is null or kind = ${kind})
        and (${q.notebookId === undefined} or notebook_id is null
             or notebook_id = ${q.notebookId ?? null})
        and (${q.notebookId !== null} or notebook_id is null)
      order by lower(name), id`;
    return rows.map(promptOf);
  }
  async prompt(ws: string, id: string) {
    const rows = await this.sql<PromptRow[]>`
      select * from core.saved_prompts where workspace_id = ${ws} and id = ${id}`;
    return rows[0] ? promptOf(rows[0]) : null;
  }
  async putPrompt(ws: string, p: SavedPrompt, mode: 'insert' | 'update') {
    try {
      if (mode === 'insert')
        await this.sql`
          insert into core.saved_prompts
            (id, workspace_id, kind, name, body, notebook_id, model, apply_to_new_sources, variables, created_at, updated_at)
          values (${p.id}, ${ws}, ${p.kind}, ${p.name}, ${p.body}, ${p.notebook_id}, ${p.model},
                  ${p.apply_to_new_sources}, ${p.variables}, ${p.created_at}, ${p.updated_at})`;
      else
        await this.sql`
          update core.saved_prompts set name = ${p.name}, body = ${p.body}, model = ${p.model},
            apply_to_new_sources = ${p.apply_to_new_sources}, variables = ${p.variables},
            updated_at = ${p.updated_at}
          where workspace_id = ${ws} and id = ${p.id}`;
    } catch (e) {
      if (isUnique(e)) throw new NameTaken(p.name);
      throw e;
    }
  }
  async removePrompt(ws: string, id: string) {
    const r = await this
      .sql`delete from core.saved_prompts where workspace_id = ${ws} and id = ${id} returning id`;
    return r.length > 0;
  }
  async applyOnNew(ws: string) {
    const rows = await this.sql<PromptRow[]>`
      select * from core.saved_prompts
      where workspace_id = ${ws} and kind = 'transformation' and apply_to_new_sources
      order by lower(name), id`;
    return rows.map(promptOf);
  }

  async personas(ws: string, notebookId?: string | null) {
    const rows = await this.sql<PersonaRow[]>`
      select * from core.saved_personas
      where workspace_id = ${ws}
        and (${notebookId === undefined} or notebook_id is null or notebook_id = ${notebookId ?? null})
        and (${notebookId !== null} or notebook_id is null)
      order by lower(name), id`;
    return rows.map(personaOf);
  }
  async persona(ws: string, id: string) {
    const rows = await this.sql<PersonaRow[]>`
      select * from core.saved_personas where workspace_id = ${ws} and id = ${id}`;
    return rows[0] ? personaOf(rows[0]) : null;
  }
  async putPersona(ws: string, p: Persona, mode: 'insert' | 'update') {
    try {
      if (mode === 'insert')
        await this.sql`
          insert into core.saved_personas (id, workspace_id, name, prompt, notebook_id, model, tool_preset, created_at, updated_at)
          values (${p.id}, ${ws}, ${p.name}, ${p.prompt}, ${p.notebook_id}, ${p.model}, ${p.tool_preset},
                  ${p.created_at}, ${p.updated_at})`;
      else
        await this.sql`
          update core.saved_personas set name = ${p.name}, prompt = ${p.prompt}, model = ${p.model},
            tool_preset = ${p.tool_preset}, updated_at = ${p.updated_at}
          where workspace_id = ${ws} and id = ${p.id}`;
    } catch (e) {
      if (isUnique(e)) throw new NameTaken(p.name);
      throw e;
    }
  }
  async removePersona(ws: string, id: string) {
    const r = await this
      .sql`delete from core.saved_personas where workspace_id = ${ws} and id = ${id} returning id`;
    return r.length > 0;
  }
}
