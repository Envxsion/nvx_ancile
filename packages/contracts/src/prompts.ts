/**
 * ------------------------------------------------------------------
 *  Title    |  The prompt library, personas and source transformations
 *  Ref      |  roadmap W3 · spec W3
 *  ID       |  contracts
 * ------------------------------------------------------------------
 *  Purpose  |  Three things a person saves and reuses. A prompt is
 *           |  text with `{{variables}}` that the composer's "/" menu
 *           |  offers and a form fills. A persona is a prompt, a model
 *           |  and a set of tools (a tool preset) for a notebook; one
 *           |  chosen for a thread sets those on that thread. A
 *           |  transformation is a saved prompt that runs on a source
 *           |  and leaves a searchable summary on it.
 *  How      |  `variablesOf` and `fillPrompt` are the one place that
 *           |  reads `{{name}}`, so the form, the preview, the server
 *           |  and a test agree. A value is put in as it is, in one
 *           |  pass: a value that holds "{{other}}" cannot rewrite the
 *           |  prompt. `outcomeOf` and `cleanResult` say what a model's
 *           |  answer to a transformation is worth keeping: non-empty
 *           |  after thinking text is removed, and not cut by a length
 *           |  limit (from open-notebook, MIT).
 *  Note     |  A persona's tools are a tool preset: the same narrowing
 *           |  rules a notebook or thread can already choose. Nothing
 *           |  here grants anything; the gate still decides every call.
 * ------------------------------------------------------------------
 */
import { z } from 'zod';
import { ToolPresetId } from './scopes';

/* ---- Variables ---------------------------------------------------------- */

const NAME = '[A-Za-z_][A-Za-z0-9_]{0,39}';

/** The most variables one prompt may ask for, so the form stays a form. */
export const MAX_PROMPT_VARIABLES = 12;
export const PROMPT_BODY_MAX = 20_000;
/** Matches a persona's place in a thread's own persona line (AncileInstructions.persona). */
export const PERSONA_PROMPT_MAX = 1_000;

/** The names a prompt asks for, once each, in the order they first appear. */
export function variablesOf(body: string): string[] {
  const seen = new Set<string>();
  for (const m of body.matchAll(new RegExp(`\\{\\{\\s*(${NAME})\\s*\\}\\}`, 'g'))) seen.add(m[1] as string);
  return [...seen];
}

/**
 * The prompt with each `{{name}}` replaced by its value. One pass over the prompt, so a value that itself
 * holds "{{other}}" is kept as written. A name with no value, or an empty one, is `missing` and stays as typed.
 */
export function fillPrompt(
  body: string,
  values: Readonly<Record<string, string>>,
): { text: string; missing: string[] } {
  const missing = new Set<string>();
  const text = body.replace(new RegExp(`\\{\\{\\s*(${NAME})\\s*\\}\\}`, 'g'), (whole, name: string) => {
    const v = Object.hasOwn(values, name) ? values[name] : undefined;
    if (v === undefined || v.trim() === '') {
      missing.add(name);
      return whole;
    }
    return v;
  });
  return { text, missing: [...missing] };
}

/* ---- The library -------------------------------------------------------- */

export const PromptKind = z.enum(['prompt', 'transformation']);
export type PromptKind = z.infer<typeof PromptKind>;

export const SavedPrompt = z.object({
  id: z.string(),
  kind: PromptKind,
  name: z.string().min(1).max(80),
  body: z.string().min(1).max(PROMPT_BODY_MAX),
  /** null: the whole workspace. Otherwise only this notebook sees it. */
  notebook_id: z.string().nullable(),
  /** Transformations only: the model to run it on; null lets the utility class choose. */
  model: z.string().nullable(),
  /** Transformations only: run on every source added from now on. */
  apply_to_new_sources: z.boolean(),
  /** What the body asks for (derived, so the picker needs no parsing). */
  variables: z.array(z.string()),
  created_at: z.string(),
  updated_at: z.string(),
});
export type SavedPrompt = z.infer<typeof SavedPrompt>;

export const CreatePromptRequest = z
  .object({
    kind: PromptKind.default('prompt'),
    name: z.string().trim().min(1).max(80),
    body: z.string().min(1).max(PROMPT_BODY_MAX),
    notebook_id: z.string().nullable().default(null),
    model: z.string().min(1).max(200).nullable().default(null),
    apply_to_new_sources: z.boolean().default(false),
  })
  .strict();
export type CreatePromptRequest = z.infer<typeof CreatePromptRequest>;

export const UpdatePromptRequest = z
  .object({
    name: z.string().trim().min(1).max(80).optional(),
    body: z.string().min(1).max(PROMPT_BODY_MAX).optional(),
    model: z.string().min(1).max(200).nullable().optional(),
    apply_to_new_sources: z.boolean().optional(),
  })
  .strict();
export type UpdatePromptRequest = z.infer<typeof UpdatePromptRequest>;

/** GET /prompts?notebook=: what a notebook sees (the workspace's and its own), or only the workspace's. */
export const PromptList = z.object({ prompts: z.array(SavedPrompt) });
export type PromptList = z.infer<typeof PromptList>;

export const RenderPromptRequest = z
  .object({ values: z.record(z.string(), z.string().max(PROMPT_BODY_MAX)).default({}) })
  .strict();
export const RenderedPrompt = z.object({ text: z.string(), missing: z.array(z.string()) });
export type RenderedPrompt = z.infer<typeof RenderedPrompt>;

/** The name as it is typed after "/" in the composer: lower case, words joined by hyphens. */
export function slashName(name: string): string {
  const s = name
    .normalize('NFKD')
    .replace(MARKS, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  if (!s) return 'prompt';
  // The composer reads a command only when a letter comes first ("/2024-notes" is a message).
  return /^[a-z]/.test(s) ? s : `p-${s}`;
}

/** Combining marks, written as an escape so no formatter turns them into invisible characters. */
const MARKS = /[\u0300-\u036f]/g;

/* ---- Personas ----------------------------------------------------------- */

export const Persona = z.object({
  id: z.string(),
  name: z.string().min(1).max(60),
  /** Who the assistant is: it becomes the thread's persona line. */
  prompt: z.string().min(1).max(PERSONA_PROMPT_MAX),
  notebook_id: z.string().nullable(),
  /** The model to ask first; null leaves the thread's own. */
  model: z.string().nullable(),
  /** A tool preset (built-in or your own) the thread is narrowed to; null leaves tools as they are. */
  tool_preset: ToolPresetId.nullable(),
  created_at: z.string(),
  updated_at: z.string(),
});
export type Persona = z.infer<typeof Persona>;

/** What is wrong with a persona right now, read live every time (a model can disappear overnight). */
export const PersonaState = z.object({
  /** `not_allowed` only when asked for a thread: its notebook keeps to models on this computer and this is not one. */
  model: z.enum(['none', 'ok', 'gone', 'not_ready', 'not_allowed']),
  tool_preset: z.enum(['none', 'ok', 'missing']),
});
export type PersonaState = z.infer<typeof PersonaState>;

export const PersonaView = Persona.extend({ state: PersonaState });
export type PersonaView = z.infer<typeof PersonaView>;

export const PersonaList = z.object({ personas: z.array(PersonaView) });
export type PersonaList = z.infer<typeof PersonaList>;

export const CreatePersonaRequest = z
  .object({
    name: z.string().trim().min(1).max(60),
    prompt: z.string().min(1).max(PERSONA_PROMPT_MAX),
    notebook_id: z.string().nullable().default(null),
    model: z.string().min(1).max(200).nullable().default(null),
    tool_preset: ToolPresetId.nullable().default(null),
  })
  .strict();
export type CreatePersonaRequest = z.infer<typeof CreatePersonaRequest>;

export const UpdatePersonaRequest = z
  .object({
    name: z.string().trim().min(1).max(60).optional(),
    prompt: z.string().min(1).max(PERSONA_PROMPT_MAX).optional(),
    model: z.string().min(1).max(200).nullable().optional(),
    tool_preset: ToolPresetId.nullable().optional(),
  })
  .strict();
export type UpdatePersonaRequest = z.infer<typeof UpdatePersonaRequest>;

/** POST /threads/:id/persona. null takes the persona off (the model and tools stay as they are). */
export const ChoosePersonaRequest = z.object({ persona_id: z.string().nullable() }).strict();
export type ChoosePersonaRequest = z.infer<typeof ChoosePersonaRequest>;

export const PERSONA_NOTICE_CODES = [
  'persona.model_gone',
  'persona.model_not_ready',
  'persona.model_not_allowed',
  'persona.tool_preset_missing',
  'persona.cleared',
] as const;

/** Something the person must hear about: a part of the persona that could not be applied, and what was done instead. */
export const PersonaNotice = z.object({
  code: z.enum(PERSONA_NOTICE_CODES),
  title: z.string(),
  hint: z.string(),
});
export type PersonaNotice = z.infer<typeof PersonaNotice>;

/**
 * What a choice changed on the thread, as it was before: the persona line and the persona that was on, and
 * the model and the tool preset only when the choice set them. Sent back to POST /threads/:id/persona/undo.
 */
export const PersonaPrevious = z
  .object({
    persona: z.string().max(PERSONA_PROMPT_MAX),
    persona_id: z.string().nullable(),
    model: z.string().nullable().optional(),
    tool_preset: ToolPresetId.nullable().optional(),
  })
  .strict();
export type PersonaPrevious = z.infer<typeof PersonaPrevious>;

export const PersonaChosen = z.object({
  thread_id: z.string(),
  persona_id: z.string().nullable(),
  /** What the thread asks first now (null: the task class decides). */
  model: z.string().nullable(),
  tool_preset: z.string().nullable(),
  /** Which parts were set. */
  applied: z.object({ persona: z.boolean(), model: z.boolean(), tool_preset: z.boolean() }),
  notices: z.array(PersonaNotice),
  /** The way back: what to send to undo this choice. */
  previous: PersonaPrevious,
});
export type PersonaChosen = z.infer<typeof PersonaChosen>;

/* ---- Transformations ---------------------------------------------------- */

/** The most of a source a transformation reads (characters); a longer one is cut and the result says so. */
export const TRANSFORM_SOURCE_CHARS = 40_000;

export const RunTransformationRequest = z.object({ source_id: z.string().min(1) }).strict();
export type RunTransformationRequest = z.infer<typeof RunTransformationRequest>;

export const TRANSFORM_SKIPS = ['empty', 'length', 'refused', 'not_in_scope', 'exists', 'not_ready'] as const;
export type TransformSkip = (typeof TRANSFORM_SKIPS)[number];

/** What a run did: saved a summary on the source, or kept nothing and said why. */
export const TransformationRun = z.object({
  status: z.enum(['saved', 'skipped']),
  reason: z.enum(TRANSFORM_SKIPS).nullable(),
  insight_id: z.string().nullable(),
  /** The model that answered. */
  model_id: z.string().nullable(),
  /** A sentence for the person when something was not as asked (cut source, a local model used instead). */
  note: z.string().nullable(),
});
export type TransformationRun = z.infer<typeof TransformationRun>;

/** A model's answer to a transformation, ready to keep or to refuse. */
export type TransformOutcome =
  | { keep: true; text: string }
  | { keep: false; reason: Extract<TransformSkip, 'empty' | 'length' | 'refused'> };

const THINK = ['think', 'thinking', 'thought', 'reasoning', 'reflection'];

/** The answer with its thinking text taken out: closed `<think>…</think>` blocks, and a block never closed. */
export function cleanResult(raw: string): string {
  let t = raw;
  for (const tag of THINK) {
    t = t.replace(new RegExp(`<${tag}\\b[^>]*>[\\s\\S]*?</${tag}\\s*>`, 'gi'), '');
    // Opened and never closed: everything after it is thinking.
    t = t.replace(new RegExp(`<${tag}\\b[^>]*>[\\s\\S]*$`, 'i'), '');
    // Closed with no opening (the opening was cut off): everything before it is thinking.
    t = t.replace(new RegExp(`^[\\s\\S]*?</${tag}\\s*>`, 'i'), '');
  }
  return t.trim();
}

/**
 * Is this answer worth keeping? Saved only when it is non-empty once thinking text is removed and the model
 * did not stop on a length limit (a half-finished summary is worse than none). A refusal is never kept.
 */
export function outcomeOf(raw: string, finish: string | null | undefined): TransformOutcome {
  if (finish === 'length') return { keep: false, reason: 'length' };
  if (finish === 'content_filter') return { keep: false, reason: 'refused' };
  const text = cleanResult(raw);
  return text ? { keep: true, text } : { keep: false, reason: 'empty' };
}

/** The sentence a skipped run shows. */
export const SKIP_WORDS: Record<TransformSkip, { title: string; hint: string }> = {
  empty: {
    title: 'The model gave no answer to keep',
    hint: 'Nothing was saved. Run it again, or choose another model for this transformation.',
  },
  length: {
    title: 'The answer was cut off by the length limit',
    hint: 'Nothing was saved, because half a summary misleads. Ask for a shorter result, or choose a model with more room.',
  },
  refused: {
    title: 'The model declined',
    hint: 'Nothing was saved. Choose another model for this transformation.',
  },
  not_in_scope: {
    title: 'This source is not in that notebook',
    hint: 'A transformation saved for one notebook only runs on its sources.',
  },
  exists: { title: 'This source already has that summary', hint: 'Run it from the source to make it again.' },
  not_ready: {
    title: 'This source is not ready yet',
    hint: 'Wait until it has finished being read, then run it again.',
  },
};

/**
 * What Core sends Knowledge to run one transformation on one source (POST /kn/v1/transformations/run). The
 * prompt travels as data: Knowledge puts it into its fixed template and never runs it as its own instruction.
 */
export const KnowledgeTransformRequest = z.object({
  transformation: z.object({
    id: z.string(),
    name: z.string(),
    prompt: z.string().min(1).max(PROMPT_BODY_MAX),
    /** A model id to ask first; null leaves it to the utility class. */
    model: z.string().nullable(),
    /** The notebook it was saved for, or null for every notebook: a source outside it is skipped. */
    notebook_id: z.string().nullable(),
    apply_to_new_sources: z.boolean(),
  }),
  source_id: z.string().min(1),
  /** Skip a source that already has this transformation's summary (the run for a new source). */
  only_if_missing: z.boolean().default(false),
});
export type KnowledgeTransformRequest = z.infer<typeof KnowledgeTransformRequest>;

/** One transformation's saved summary on a source, as GET /transformations/results lists it. */
export const SourceSummary = z.object({
  id: z.string(),
  source_id: z.string(),
  transformation_id: z.string(),
  content_md: z.string(),
  model_id: z.string(),
  created_at: z.string(),
});
export type SourceSummary = z.infer<typeof SourceSummary>;
