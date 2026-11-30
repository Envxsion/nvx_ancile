/**
 * ------------------------------------------------------------------
 *  Title    |  Keystone: answers in the bar, and friction by choice
 *  Ref      |  K4a · K4a · DESIGN §13.11
 *  ID       |  contracts
 * ------------------------------------------------------------------
 *  Purpose  |  What the bar asks Core for an answer, what Core streams
 *           |  back, and the one preference the bar keeps beside its
 *           |  trigger words: which commands need a hold or a typed
 *           |  confirmation.
 *  How      |  POST /keystone/answer answers in lines of JSON, one
 *           |  event each (`start`, `delta`, `done`, or `error`; with
 *           |  tools, also `step` for each thing the model looked up and
 *           |  `citations` for the sources its tools read).
 *           |  POST /keystone/answer/thread keeps a finished answer as
 *           |  a thread to follow up. Reading a notebook or a thread
 *           |  is a flag the person set on a chip: Core reads nothing
 *           |  that is not flagged. A private notebook is answered by a
 *           |  model on this computer or not at all.
 *  Note     |  Citations carry where a passage or message came from,
 *           |  never more text than a snippet. `keyboard.friction`
 *           |  (prefs.ts) holds command id to 'hold' or 'type'.
 * ------------------------------------------------------------------
 */

import { z } from 'zod';
import { Surface } from './surface';

export const KEYSTONE_QUESTION_MAX = 600;
export const KEYSTONE_ANSWER_MAX = 6000;
export const KEYSTONE_CITATIONS_MAX = 8;
/** Every source one answer may carry in all: the workspace's own, then what its tools read (web pages, guide passages). */
export const KEYSTONE_SOURCES_MAX = 14;
export const KEYSTONE_FRICTION_MAX = 100;

/** One passage of the guide: where it is from, and its words (capped). */
export const KeystoneGuidePassage = z
  .object({
    title: z.string().min(1).max(120),
    section: z.string().max(120).optional(),
    text: z.string().min(1).max(700),
  })
  .strict();
export type KeystoneGuidePassage = z.infer<typeof KeystoneGuidePassage>;

/**
 * The whole guide, pushed by the Cockpit (which holds it) so Core can search it for a thread's model too.
 * Words only, held in memory, replaced as a whole; never run or drawn as anything but text.
 */
export const KeystoneGuidePush = z
  .object({
    /** A short fingerprint of the guide's text: a push with the same one is a no-op. */
    version: z.string().min(1).max(64),
    passages: z.array(KeystoneGuidePassage).min(1).max(4000),
  })
  .strict();
export type KeystoneGuidePush = z.infer<typeof KeystoneGuidePush>;

/** What the person confirmed on the scope chips: Core reads a notebook or a thread only when its flag is true. */
export const KeystoneRead = z
  .object({
    notebook: z.boolean().default(false),
    thread: z.boolean().default(false),
    /** NK2b: the note named by `note_id`, as its only scope. */
    note: z.boolean().optional(),
  })
  .strict();
export type KeystoneRead = z.infer<typeof KeystoneRead>;

export const KeystoneAnswerRequest = z
  .object({
    question: z.string().trim().min(2).max(KEYSTONE_QUESTION_MAX),
    /** The notebook in view. Named so a private one is kept to models on this computer. */
    notebook_id: z.string().min(1).nullable().optional(),
    /** The thread in view. */
    thread_id: z.string().min(1).nullable().optional(),
    /** NK2b: "Ask about this note": the answer reads this note and nothing else, and only when `read.note` is true. */
    note_id: z.string().min(1).nullable().optional(),
    read: KeystoneRead.default({ notebook: false, thread: false }),
    /**
     * K5: the passages of NVX Ancile's own guide the Cockpit found for this question (the guide and its search live
     * in the app). At most five, each capped. They are candidates, never a decision: the model asks for them with
     * `guide_search` when it judges the question is about NVX Ancile (a model that takes no tools is given them as
     * material it may ignore).
     */
    guide: z.array(KeystoneGuidePassage).max(5).optional(),
    /**
     * The person chose the free preview row ("Drawn from Open-Meteo. No model asked"): Core draws the view the
     * words name and asks no model. Absent, Enter on Answer asks the model, which has the lookups as tools.
     */
    preview: z.boolean().optional(),
  })
  .strict();
export type KeystoneAnswerRequest = z.infer<typeof KeystoneAnswerRequest>;

/** Where a cited piece came from, enough to open it. */
export const KeystoneCitation = z.object({
  /** The number the answer cites it by: [1], [2]. */
  n: z.number().int().min(1),
  /** `web` is a page a tool read (with its `url`); `guide` is a passage of NVX Ancile's own guide. */
  kind: z.enum(['passage', 'message', 'note', 'web', 'guide']),
  title: z.string(),
  snippet: z.string().max(400),
  /** A web page's address (http or https). Opened in a new tab, never fetched by the Cockpit. */
  url: z.string().max(2000).nullable().optional(),
  /** A guide passage's section heading. */
  section: z.string().max(120).nullable().optional(),
  notebook_id: z.string().nullable(),
  /** A passage: its source and where in it. */
  source_id: z.string().nullable().optional(),
  chunk_id: z.string().nullable().optional(),
  char_start: z.number().int().nullable().optional(),
  char_end: z.number().int().nullable().optional(),
  version: z.number().int().nullable().optional(),
  /** A message: its thread and itself. */
  thread_id: z.string().nullable().optional(),
  message_id: z.string().nullable().optional(),
  /** NK2b: a note's paragraph ("Ask about this note"). */
  note_id: z.string().nullable().optional(),
  paragraph: z.number().int().positive().nullable().optional(),
});
export type KeystoneCitation = z.infer<typeof KeystoneCitation>;

/** What a step read: a line to show, and where it opens (a web address, or the citation's number). */
export const KeystoneStepSource = z.object({
  title: z.string().max(200),
  url: z.string().max(2000).nullable().optional(),
  /** The citation this source was numbered as, so the Cockpit opens it the same way as a [n] in the words. */
  n: z.number().int().min(1).optional(),
});
export type KeystoneStepSource = z.infer<typeof KeystoneStepSource>;

export const KeystoneModel = z.object({
  id: z.string(),
  name: z.string(),
  /** tiny, fast, balanced or best (the model tiers). */
  tier: z.enum(['tiny', 'fast', 'balanced', 'best']),
  /** Runs on this computer or a network you run: nothing left it. */
  local: z.boolean(),
});
export type KeystoneModel = z.infer<typeof KeystoneModel>;

/**
 * DI3c: the box a surface has in the bar, one for each kind, so the bar grows once, to its final size, and nothing
 * moves when the data arrives (design 6.4). Heights are in the Cockpit's own CSS (keystone.css, `data-box`).
 */
export const KEYSTONE_SURFACE_BOX = {
  figures: 'compact',
  action: 'compact',
  choices: 'regular',
  compare: 'regular',
  timeline: 'regular',
  form: 'tall',
  chart: 'tall',
  table: 'tall',
  diagram: 'tall',
} as const satisfies Record<string, 'compact' | 'regular' | 'tall'>;
export type KeystoneSurfaceBox = 'compact' | 'regular' | 'tall';
export const boxOfKind = (kind: string): KeystoneSurfaceBox =>
  (KEYSTONE_SURFACE_BOX as Record<string, KeystoneSurfaceBox>)[kind] ?? 'regular';

/**
 * Which rung of the ladder answered (design 6.1): 1, the words named a view and Core drew it, no model;
 * 2, a decision model chose the view (off until measured); 3, the model that answered asked for the surface.
 */
export const KeystoneRung = z.union([z.literal(1), z.literal(2), z.literal(3)]);
export type KeystoneRung = z.infer<typeof KeystoneRung>;

export const KeystoneAnswerEvent = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('start'),
    /** Null when no model answers (a view drew it): the bar then has no model line. */
    model: KeystoneModel.nullable(),
    /** The notebook in view is private: only models on this computer were considered. */
    private: z.boolean(),
    /** What was read for this answer, as the person confirmed it. */
    read: KeystoneRead,
    citations: z.array(KeystoneCitation).max(KEYSTONE_CITATIONS_MAX),
  }),
  z.object({ type: z.literal('delta'), text: z.string() }),
  z.object({
    type: z.literal('done'),
    model_id: z.string(),
    /** The citation numbers the answer used. */
    cited: z.array(z.number().int()),
    input_tokens: z.number().int().nonnegative(),
    output_tokens: z.number().int().nonnegative(),
    cost_usd: z.number().nonnegative().nullable(),
    /** The answer's tool results and cards, kept for "Open as a thread" (absent when it used no tool). */
    answer_id: z.string().max(40).optional(),
  }),
  z.object({
    type: z.literal('error'),
    error: z.object({ code: z.string(), title: z.string(), hint: z.string() }),
  }),
  /**
   * DI3c: a surface is on its way. On rung 1 this is the first thing sent, before any model has been asked anything.
   * The stored surface rides along so the bar needs no second read; `line` says in words what drew it.
   */
  z.object({
    type: z.literal('surface_open'),
    surface: Surface,
    size: z.enum(['compact', 'regular', 'tall']),
    rung: KeystoneRung,
    /** The view that drew it, when one did. */
    view: z.string().max(60).optional(),
    /** "Drawn from your usage records. No model was asked." */
    line: z.string().max(200).optional(),
    /** K5: a second surface beside the first (a lookup's chart under its figures): it adds, it does not replace. */
    also: z.boolean().optional(),
  }),
  /**
   * GEN2: the model that is answering has begun writing a surface, and nothing of it can be shown yet: the bar draws
   * the wireframe in the surface's box until `surface_open`. Sent again with `kind` once the model has named it. Never
   * sent for a plain answer, and only by a model that streams a call's arguments.
   */
  z.object({ type: z.literal('surface_building'), kind: z.string().max(24).optional() }),
  /**
   * One thing the answering model looked up with a tool, in words: "Looked up the weather in Hobart", "Searched the
   * web: Vice Beach GTA 6 map". Sent when it starts (`running`) and again, with the same id, when it ends.
   */
  z.object({
    type: z.literal('step'),
    id: z.string().max(60),
    tool: z.string().max(40),
    label: z.string().max(200),
    state: z.enum(['running', 'done', 'failed']),
    /** What it read, one line each. */
    sources: z.array(KeystoneStepSource).max(10).optional(),
  }),
  /** Sources the model's tools found, numbered after the ones sent with `start`. They add; they never replace. */
  z.object({
    type: z.literal('citations'),
    add: z.array(KeystoneCitation).min(1).max(KEYSTONE_SOURCES_MAX),
  }),
  /** Data for the surface at a JSON Pointer path (A2UI's data model), applied as it arrives. */
  z.object({
    type: z.literal('surface_data'),
    surface_id: z.string(),
    path: z.string().max(200),
    value: z.unknown(),
  }),
  /** Nothing more is coming for this surface. */
  z.object({ type: z.literal('surface_done'), surface_id: z.string() }),
]);
export type KeystoneAnswerEvent = z.infer<typeof KeystoneAnswerEvent>;

/** "Open as a thread": the question and its answer carried into a new thread. */
export const KeystoneToThreadRequest = z
  .object({
    question: z.string().trim().min(2).max(KEYSTONE_QUESTION_MAX),
    answer: z.string().trim().min(1).max(KEYSTONE_ANSWER_MAX),
    notebook_id: z.string().min(1).nullable().optional(),
    model_id: z.string().min(1).nullable().optional(),
    citations: z.array(KeystoneCitation).max(KEYSTONE_SOURCES_MAX).default([]),
    /** The `answer_id` of the `done` event: Core then carries the answer's tool results and every card into the thread. */
    answer_id: z.string().max(40).nullable().optional(),
    /** DI3c: the surface the answer carried: the new thread gets a copy of its own and the block that shows it. */
    surface_id: z
      .string()
      .regex(/^sf_[a-z0-9]{16}$/)
      .nullable()
      .optional(),
  })
  .strict();
export type KeystoneToThreadRequest = z.infer<typeof KeystoneToThreadRequest>;

export const KeystoneToThreadReply = z.object({ thread_id: z.string() });
export type KeystoneToThreadReply = z.infer<typeof KeystoneToThreadReply>;

/** How a command asks for more than the gate does: hold the key down, or type the word. */
export const KeystoneFriction = z.enum(['hold', 'type']);
export type KeystoneFriction = z.infer<typeof KeystoneFriction>;

/** Command id (a verb's id or a registry action's) to the friction the person chose for it. */
export const KeystoneFrictionMap = z
  .record(z.string().regex(/^[a-z][a-z0-9:-]{0,59}$/), KeystoneFriction)
  .refine((r) => Object.keys(r).length <= KEYSTONE_FRICTION_MAX, `at most ${KEYSTONE_FRICTION_MAX} commands`);
export type KeystoneFrictionMap = z.infer<typeof KeystoneFrictionMap>;
