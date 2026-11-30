/**
 * ------------------------------------------------------------------
 *  Title    |  Personas: what a persona is worth now, and choosing one
 *  Ref      |  W3 · spec W3
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  A persona is a prompt, a model and a set of tools. Say,
 *           |  each time, whether its model and tool preset still
 *           |  exist, and set a thread to a persona: its words become
 *           |  the thread's persona line, its model the one the thread
 *           |  asks first, its preset the tools the thread is narrowed
 *           |  to.
 *  How      |  choose() applies the parts one by one and says what it
 *           |  did not apply. A model that is gone, not ready, or not
 *           |  allowed in this thread (a private notebook keeps to
 *           |  models on this computer) is never applied and never
 *           |  hidden: the thread keeps the model it had, and a notice
 *           |  names the persona's model and the one still in use.
 *           |  A missing tool preset is not applied either, because a
 *           |  thread that chose a preset which does not exist would
 *           |  allow no tool at all (scopes fail closed).
 *  Note     |  Choosing sets values on the thread, once. It grants no
 *           |  permission: a tool preset only narrows, and every call
 *           |  still goes through permissions/decide. Taking a persona
 *           |  off clears its words and leaves the model and tools as
 *           |  they are, and says so.
 * ------------------------------------------------------------------
 */

import {
  AncileError,
  type Persona,
  type PersonaChosen,
  type PersonaNotice,
  type PersonaPrevious,
  type PersonaState,
  type PersonaView,
} from '@nvx/contracts';
import { notFound } from '../obs/errors';
import type { ThreadRepo } from '../threads/repo';
import type { PromptLibrary } from './library';

export type ModelState = 'ok' | 'gone' | 'not_ready';

export interface PersonaDeps {
  library: Pick<PromptLibrary, 'persona' | 'personas'>;
  threads: Pick<ThreadRepo, 'getThread' | 'patchThread'>;
  workspaceId: string;
  /** Can this model answer now? */
  modelState: (id: string) => ModelState;
  /** The model's name for a sentence a person reads; the id when it has none. */
  modelName?: (id: string) => string;
  /** May this thread (its notebook's privacy, its own limits) use this model? */
  allowed: (threadId: string, modelId: string) => Promise<boolean>;
  presets: {
    exists: (id: string) => Promise<boolean>;
    /** The tool preset the thread itself chose (not its notebook's), or null. */
    current: (threadId: string) => Promise<string | null>;
    /** Set the thread's tool preset (null takes it off): the same write PATCH /threads/:id/scope makes. */
    apply: (threadId: string, id: string | null) => Promise<void>;
  };
}

export class PersonaService {
  constructor(private readonly d: PersonaDeps) {}

  private name(id: string) {
    return this.d.modelName?.(id) ?? id;
  }

  /** What is wrong with a persona right now, and for a thread, whether it may use the persona's model. */
  async stateOf(p: Persona, threadId?: string): Promise<PersonaState> {
    let model: PersonaState['model'] = p.model === null ? 'none' : this.d.modelState(p.model);
    if (model === 'ok' && p.model !== null && threadId && !(await this.d.allowed(threadId, p.model)))
      model = 'not_allowed';
    return {
      model,
      tool_preset:
        p.tool_preset === null ? 'none' : (await this.d.presets.exists(p.tool_preset)) ? 'ok' : 'missing',
    };
  }

  /** A notebook's personas (the workspace's and its own), each with its state. */
  async list(notebookId?: string | null, threadId?: string): Promise<PersonaView[]> {
    if (threadId) await this.thread(threadId);
    const rows = await this.d.library.personas(notebookId);
    return Promise.all(rows.map(async (p) => ({ ...p, state: await this.stateOf(p, threadId) })));
  }

  private async thread(id: string) {
    const t = await this.d.threads.getThread(id);
    if (!t || t.workspace_id !== this.d.workspaceId) throw notFound('That thread');
    return t;
  }

  async view(p: Persona): Promise<PersonaView> {
    return { ...p, state: await this.stateOf(p) };
  }

  async choose(threadId: string, personaId: string | null): Promise<PersonaChosen> {
    const t = await this.d.threads.getThread(threadId);
    if (!t || t.workspace_id !== this.d.workspaceId) throw notFound('That thread');
    const own = t.settings.ancile;
    const notices: PersonaNotice[] = [];

    // What this choice changes, as it was: the way back (undo). The model and the preset only when it sets them.
    const previous: PersonaPrevious = {
      persona: own?.persona ?? '',
      persona_id: t.settings.persona_id ?? null,
    };

    if (personaId === null) {
      await this.d.threads.patchThread(t.id, {
        settings: { ancile: { instructions: own?.instructions ?? '', persona: '' }, persona_id: null },
      });
      if (t.settings.persona_id)
        notices.push({
          code: 'persona.cleared',
          title: 'Persona taken off',
          hint: 'The model and tools it set stay as they are. Change them from the thread if you want them back.',
        });
      return {
        thread_id: t.id,
        persona_id: null,
        model: t.settings.model ?? null,
        tool_preset: null,
        applied: { persona: true, model: false, tool_preset: false },
        notices,
        previous,
      };
    }

    const p = await this.d.library.persona(personaId);
    // A persona saved for another notebook does not follow a thread out of its own.
    if (p.notebook_id && p.notebook_id !== (t.notebook_id ?? null))
      throw new AncileError({
        code: 'persona.other_notebook',
        title: `${p.name} belongs to another notebook`,
        hint: 'Choose a persona from this notebook or one saved for every notebook.',
        status: 409,
        errorClass: 'permanent',
      });

    const patch: { ancile: { instructions: string; persona: string }; persona_id: string; model?: string } = {
      ancile: { instructions: own?.instructions ?? '', persona: p.prompt },
      persona_id: p.id,
    };
    let modelApplied = false;
    let model = t.settings.model ?? null;
    if (p.model !== null) {
      const state = this.d.modelState(p.model);
      const kept = model ? this.name(model) : 'the default model';
      if (state === 'gone')
        notices.push({
          code: 'persona.model_gone',
          title: `${this.name(p.model)} is no longer available`,
          hint: `${p.name} could not set its model, so this thread keeps ${kept}. Pick another model for the persona to set one.`,
        });
      else if (state === 'not_ready')
        notices.push({
          code: 'persona.model_not_ready',
          title: `${this.name(p.model)} cannot answer right now`,
          hint: `This thread keeps ${kept}. Check the model's key or switch, then choose ${p.name} again.`,
        });
      else if (!(await this.d.allowed(t.id, p.model)))
        notices.push({
          code: 'persona.model_not_allowed',
          title: `${this.name(p.model)} is not allowed in this thread`,
          hint: `This notebook keeps its data on this computer, so this thread keeps ${kept}. Choose a model on this computer for the persona.`,
        });
      else {
        patch.model = p.model;
        previous.model = t.settings.model ?? null;
        model = p.model;
        modelApplied = true;
      }
    }

    let presetApplied = false;
    let preset: string | null = null;
    if (p.tool_preset !== null) {
      if (await this.d.presets.exists(p.tool_preset)) {
        previous.tool_preset = await this.d.presets.current(t.id);
        await this.d.presets.apply(t.id, p.tool_preset);
        presetApplied = true;
        preset = p.tool_preset;
      } else
        notices.push({
          code: 'persona.tool_preset_missing',
          title: 'The tool preset for this persona is gone',
          hint: `${p.name} asks for a tool preset that no longer exists, so this thread's tools are unchanged. Choose another preset for the persona.`,
        });
    }

    await this.d.threads.patchThread(t.id, { settings: patch });
    return {
      thread_id: t.id,
      persona_id: p.id,
      model,
      tool_preset: preset,
      applied: { persona: true, model: modelApplied, tool_preset: presetApplied },
      notices,
      previous,
    };
  }

  /**
   * Put a thread back as a choice found it (the `previous` that choice returned). Only what that choice changed is
   * touched, so a model the person has since chosen by hand is not replaced by an older one.
   */
  async undo(threadId: string, prev: PersonaPrevious): Promise<PersonaChosen> {
    const t = await this.d.threads.getThread(threadId);
    if (!t || t.workspace_id !== this.d.workspaceId) throw notFound('That thread');
    const own = t.settings.ancile;
    // The way back from this undo is the state it found, so it can be undone in turn.
    const previous: PersonaPrevious = {
      persona: own?.persona ?? '',
      persona_id: t.settings.persona_id ?? null,
    };
    const patch: {
      ancile: { instructions: string; persona: string };
      persona_id: string | null;
      model?: string | null;
    } = {
      ancile: { instructions: own?.instructions ?? '', persona: prev.persona },
      persona_id: prev.persona_id,
    };
    if (prev.model !== undefined) {
      previous.model = t.settings.model ?? null;
      patch.model = prev.model;
    }
    if (prev.tool_preset !== undefined) {
      previous.tool_preset = await this.d.presets.current(t.id);
      await this.d.presets.apply(t.id, prev.tool_preset);
    }
    await this.d.threads.patchThread(t.id, { settings: patch });
    return {
      thread_id: t.id,
      persona_id: prev.persona_id,
      model: prev.model !== undefined ? prev.model : (t.settings.model ?? null),
      tool_preset: prev.tool_preset ?? null,
      applied: {
        persona: true,
        model: prev.model !== undefined,
        tool_preset: prev.tool_preset !== undefined,
      },
      notices: [],
      previous,
    };
  }
}
