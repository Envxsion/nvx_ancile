/**
 * ------------------------------------------------------------------
 *  Title    |  The prompt library
 *  Ref      |  W3 · spec W3
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Save, list, change, remove and fill the prompts a
 *           |  person reuses, and the personas and transformations
 *           |  kept beside them. Every rule about what may be saved
 *           |  is here, so the routes and the tests meet one door.
 *  How      |  Each write checks the words (a name, a body, how many
 *           |  variables, which kind may carry a model), then asks the
 *           |  store; a taken name becomes `prompts.name_taken`. The
 *           |  variables are read from the body on every write, so a
 *           |  listing never parses. Filling is contracts' fillPrompt:
 *           |  the server and the form share it.
 *  Note     |  A transformation's body takes no `{{variables}}`: the
 *           |  source is put in by a fixed template, not by a form, so
 *           |  a variable there would never be filled (fail loudly
 *           |  rather than send "{{topic}}" to a model).
 *           |  TODO(phase-6): Pro seam.
 * ------------------------------------------------------------------
 */

import {
  AncileError,
  type CreatePersonaRequest,
  type CreatePromptRequest,
  fillPrompt,
  MAX_PROMPT_VARIABLES,
  type Persona,
  type RenderedPrompt,
  type SavedPrompt,
  type UpdatePersonaRequest,
  type UpdatePromptRequest,
  variablesOf,
} from '@nvx/contracts';
import { ulid } from 'ulid';
import { badRequest, notFound } from '../obs/errors';
import { NameTaken, type PromptQuery, type PromptStore } from './store';

export interface LibraryDeps {
  store: PromptStore;
  workspaceId: string;
  /** Does this notebook exist? A prompt saved for one that does not would never be seen. */
  notebookExists?: (id: string) => Promise<boolean>;
  now?: () => Date;
}

export const nameTaken = (what: 'prompt' | 'transformation' | 'persona', name: string): AncileError =>
  new AncileError({
    code: 'prompts.name_taken',
    title: `You already have a ${what} called ${name}`,
    hint: 'Choose another name, or change the one you have.',
    status: 409,
    errorClass: 'permanent',
  });

export class PromptLibrary {
  private readonly ws: string;
  private readonly now: () => Date;

  constructor(private readonly d: LibraryDeps) {
    this.ws = d.workspaceId;
    this.now = d.now ?? (() => new Date());
  }

  private async notebook(id: string | null) {
    if (id && this.d.notebookExists && !(await this.d.notebookExists(id))) throw notFound('That notebook');
  }

  list(q?: PromptQuery) {
    return this.d.store.prompts(this.ws, q);
  }

  async get(id: string): Promise<SavedPrompt> {
    const p = await this.d.store.prompt(this.ws, id);
    if (!p) throw notFound('That prompt');
    return p;
  }

  async create(req: CreatePromptRequest): Promise<SavedPrompt> {
    await this.notebook(req.notebook_id);
    const variables = checkBody(req.kind, req.body);
    if (req.kind === 'prompt' && (req.model || req.apply_to_new_sources))
      throw badRequest('model and apply_to_new_sources belong to a transformation, not a prompt');
    const at = this.now().toISOString();
    const p: SavedPrompt = {
      id: `${req.kind === 'prompt' ? 'prm' : 'trf'}_${ulid()}`,
      kind: req.kind,
      name: req.name,
      body: req.body,
      notebook_id: req.notebook_id,
      model: req.model,
      apply_to_new_sources: req.apply_to_new_sources,
      variables,
      created_at: at,
      updated_at: at,
    };
    await this.put(p, 'insert');
    return p;
  }

  async update(id: string, req: UpdatePromptRequest): Promise<SavedPrompt> {
    const was = await this.get(id);
    if (was.kind === 'prompt' && (req.model || req.apply_to_new_sources))
      throw badRequest('model and apply_to_new_sources belong to a transformation, not a prompt');
    const body = req.body ?? was.body;
    const p: SavedPrompt = {
      ...was,
      name: req.name ?? was.name,
      body,
      variables: checkBody(was.kind, body),
      model: req.model === undefined ? was.model : req.model,
      apply_to_new_sources: req.apply_to_new_sources ?? was.apply_to_new_sources,
      updated_at: this.now().toISOString(),
    };
    await this.put(p, 'update');
    return p;
  }

  async remove(id: string): Promise<SavedPrompt> {
    const was = await this.get(id);
    await this.d.store.removePrompt(this.ws, id);
    return was;
  }

  /** The prompt with the values put in, and the names still missing. */
  async render(id: string, values: Record<string, string>): Promise<RenderedPrompt> {
    const p = await this.get(id);
    return fillPrompt(p.body, values);
  }

  private async put(p: SavedPrompt, mode: 'insert' | 'update') {
    try {
      await this.d.store.putPrompt(this.ws, p, mode);
    } catch (e) {
      if (e instanceof NameTaken) throw nameTaken(p.kind, p.name);
      throw e;
    }
  }

  /* ---- Personas -------------------------------------------------------- */

  personas(notebookId?: string | null) {
    return this.d.store.personas(this.ws, notebookId);
  }

  async persona(id: string): Promise<Persona> {
    const p = await this.d.store.persona(this.ws, id);
    if (!p) throw notFound('That persona');
    return p;
  }

  async createPersona(req: CreatePersonaRequest): Promise<Persona> {
    await this.notebook(req.notebook_id);
    const at = this.now().toISOString();
    const p: Persona = {
      id: `prs_${ulid()}`,
      name: req.name,
      prompt: req.prompt,
      notebook_id: req.notebook_id,
      model: req.model,
      tool_preset: req.tool_preset,
      created_at: at,
      updated_at: at,
    };
    await this.putPersona(p, 'insert');
    return p;
  }

  async updatePersona(id: string, req: UpdatePersonaRequest): Promise<Persona> {
    const was = await this.persona(id);
    const p: Persona = {
      ...was,
      name: req.name ?? was.name,
      prompt: req.prompt ?? was.prompt,
      model: req.model === undefined ? was.model : req.model,
      tool_preset: req.tool_preset === undefined ? was.tool_preset : req.tool_preset,
      updated_at: this.now().toISOString(),
    };
    await this.putPersona(p, 'update');
    return p;
  }

  async removePersona(id: string): Promise<Persona> {
    const was = await this.persona(id);
    await this.d.store.removePersona(this.ws, id);
    return was;
  }

  private async putPersona(p: Persona, mode: 'insert' | 'update') {
    try {
      await this.d.store.putPersona(this.ws, p, mode);
    } catch (e) {
      if (e instanceof NameTaken) throw nameTaken('persona', p.name);
      throw e;
    }
  }
}

/** The variables a body asks for, after the rules for its kind. */
function checkBody(kind: SavedPrompt['kind'], body: string): string[] {
  const variables = variablesOf(body);
  if (kind === 'transformation' && variables.length)
    throw new AncileError({
      code: 'prompts.transformation_variables',
      title: 'A transformation cannot have {{variables}}',
      hint: `The source is added for you. Take out ${variables.map((v) => `{{${v}}}`).join(', ')}, or save this as a prompt instead.`,
      status: 400,
      errorClass: 'permanent',
    });
  if (variables.length > MAX_PROMPT_VARIABLES)
    throw new AncileError({
      code: 'prompts.too_many_variables',
      title: `A prompt can ask for ${MAX_PROMPT_VARIABLES} things at most`,
      hint: `This one asks for ${variables.length}. Take some out, or split it into two prompts.`,
      status: 400,
      errorClass: 'permanent',
    });
  return variables;
}
