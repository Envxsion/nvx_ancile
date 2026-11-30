/**
 * ------------------------------------------------------------------
 *  Title    |  Surface: the small typed format a model asks with
 *  Ref      |  roadmap DI1, GU1 · spec DI3 §2, §3
 *  ID       |  contracts
 * ------------------------------------------------------------------
 *  Purpose  |  The one shape every surface has: a model (or Ancile's
 *           |  own code) names a kind and fills a handful of typed
 *           |  fields; the Cockpit draws it with Aperture components.
 *           |  The model never writes position, size, colour, font,
 *           |  icon or layout: there is nothing decorative to write.
 *  How      |  A call is { kind, spec }. `kind` is a string, not an
 *           |  enum, so a new kind never changes the tools block (a
 *           |  changed tools block is a prefix break, CA6a). The zod
 *           |  shapes here are strict (an unknown field is named, never
 *           |  dropped); the real limits and every other rule are in
 *           |  surface-check.ts, so a failing spec is answered in
 *           |  plain sentences. A stored surface adds its id, where it
 *           |  was made, whether it waits for the person, and the
 *           |  answer. An answer is an id, never a label, so a hostile
 *           |  label is never read back as an instruction.
 *  Note     |  Text in a spec comes from models, repositories and the
 *           |  web. It is data: drawn as a text node, never Markdown,
 *           |  never run. Part A of the catalogue holds
 *           |  choices, form, compare, action and diagram; the data
 *           |  kinds (chart, table, timeline, figures) are Part B and
 *           |  live in surface-view.ts (their specs) and
 *           |  surface-views.ts (the views they name).
 * ------------------------------------------------------------------
 */

import { z } from 'zod';
import type { DiagramSpec } from './diagram';
import { SURFACE_FENCE, SURFACE_ID } from './surface-fence';
import type { CanvasSpec } from './surface-kinds/canvas';
import type { ChangesSpec } from './surface-kinds/changes';
import type { ComposeSpec } from './surface-kinds/compose';
import type { MemorySpec } from './surface-kinds/memory';
import type { PlanSpecAny } from './surface-kinds/plan';
import type { ScheduleSpec } from './surface-kinds/schedule';
import type { ChartSpec, FiguresSpec, TableSpec, TimelineSpec } from './surface-view';

/** The catalogue's version: stored with every surface, so a later catalogue never needs a migration. */
export const SURFACE_CATALOG_VERSION = 0;
/** The catalogue's name on the inside wire (a URI by A2UI's convention; it is never fetched). */
export const SURFACE_CATALOG_ID = 'https://ancile.nvx.sh/catalogs/surfaces/v0/catalog.json';

/** Every kind the catalogue will hold. Which are drawn today is `available` in surface-catalog.ts. */
export const SURFACE_KINDS = [
  'choices',
  'form',
  'compare',
  'timeline',
  'figures',
  'chart',
  'diagram',
  'table',
  'action',
  // DI3e: work in progress.
  'plan',
  'changes',
  // DI3f: things that last, proposed and never made on their own.
  'schedule',
  'memory',
  // CMP1: a card the model lays out itself, only when no kind above fits.
  'compose',
  // CMP1b: a live page (rotates, moves, simulates) in the artifact sandbox, for a picture compose cannot make move.
  'canvas',
] as const;
export type SurfaceKind = (typeof SURFACE_KINDS)[number];

/** The limits the checker holds a spec to (the zod shapes below only stop a runaway). */
export const SURFACE_LIMITS = {
  /** A spec's JSON, in bytes. */
  specBytes: 16384,
  /**
   * Options, fields, items, attributes, actions and previews together, after expansion. The limits below are
   * wide enough for the labels models really write (45 to 49 characters is ordinary): refusing one turned a
   * form into a list of questions in prose. They stop a runaway, not ordinary wording.
   */
  parts: 40,
  ask: 300,
  title: 90,
  note: 240,
  cell: 140,
  optionLabel: 72,
  fieldLabel: 72,
  submit: 40,
  actionLabel: 40,
  why: 240,
  assumption: 200,
  id: 40,
  optionsMin: 2,
  optionsMax: 10,
  fieldsMin: 1,
  fieldsMax: 12,
  fieldOptionsMax: 16,
  compareItemsMin: 2,
  compareItemsMax: 6,
  compareAttrsMin: 2,
  compareAttrsMax: 10,
  actionsMax: 4,
  previewText: 200,
  swatches: 8,
  /**
   * Cards one answer may carry (a fourth is refused), and questions that wait in one run. Was one: on 25 Nov a card
   * with a slip in it could not be redrawn in the same answer, and a map and a chart could not sit together.
   */
  perAnswer: 3,
  waitingPerRun: 3,
} as const;

/** Letters, digits and `_ . : -`, as a diagram's ids are. */
export const SURFACE_LOCAL_ID = /^[A-Za-z0-9][A-Za-z0-9_.:-]*$/;

const id = z.string().max(120);
const text = (max: number) => z.string().max(max * 8);

/** The previews a choice may ask for. Exactly one key; each is named, never drawn, by the model. */
export const PREVIEW_KEYS = ['motion', 'swatch', 'type', 'layout', 'text', 'diagram', 'image'] as const;
/** The closed set of schematic thumbnails a `layout` preview may name. */
export const PREVIEW_LAYOUTS = [
  'list',
  'split',
  'grid',
  'stack',
  'sidebar',
  'tabs',
  'board',
  'table',
] as const;
/** The type sizes (px) a `type` preview may name: the scale's own. */
export const PREVIEW_TYPE_SIZES = [12, 13, 14, 16, 18, 20, 24, 32, 40, 48] as const;
/** Motion names a preview may use besides an Aperture intent. */
export const PREVIEW_MOTIONS_PLAIN = ['fade', 'none'] as const;

export const SurfacePreview = z
  .object({
    /** An Aperture intent name (`arrive`, `transform`, ...), or `fade` or `none`. */
    motion: z.string().max(40).optional(),
    /** The motion's time in milliseconds. */
    ms: z.number().int().min(0).max(3000).optional(),
    /** Token names, or literal colours as data when the work is the person's own design. */
    swatch: z.array(z.string().max(40)).max(40).optional(),
    type: z
      .object({ font: z.string().max(80), size: z.number() })
      .strict()
      .optional(),
    layout: z.string().max(24).optional(),
    text: text(200).optional(),
    /** The id of a diagram Ancile already holds. */
    diagram: z.string().max(40).optional(),
    /** The id of an image Ancile already holds. */
    image: z.string().max(40).optional(),
  })
  .strict();
export type SurfacePreview = z.infer<typeof SurfacePreview>;

/** One slider whose value drives every preview on the Cockpit; only the value chosen goes back. */
export const SurfaceTune = z
  .object({
    label: text(40),
    min: z.number(),
    max: z.number(),
    step: z.number().positive().optional(),
    value: z.number(),
    unit: z.string().max(12).optional(),
  })
  .strict();
export type SurfaceTune = z.infer<typeof SurfaceTune>;

export const SurfaceChoiceOption = z
  .object({
    id,
    label: text(40),
    note: text(140).optional(),
    preview: SurfacePreview.optional(),
  })
  .strict();
export type SurfaceChoiceOption = z.infer<typeof SurfaceChoiceOption>;

/** The person must pick, and the options are easier to judge seen than described. */
export const ChoicesSpec = z
  .object({
    ask: text(200),
    options: z.array(SurfaceChoiceOption).max(50),
    pick: z.enum(['one', 'many']).optional(),
    /** The option id (or ids, for `many`) used when nobody answers. Required with `wait`. */
    default: z.union([id, z.array(id).max(50)]).optional(),
    /** Allow a free-text answer beside the options. */
    other: z.boolean().optional(),
    /** Pause the run until the person answers. */
    wait: z.boolean().optional(),
    /** True when the choice cannot be undone (so the question waits even when NVX Ancile is on Auto). */
    irreversible: z.boolean().optional(),
    /** A decision that matters and that the person's words do not settle (so the question waits even on Auto). */
    critical: z.boolean().optional(),
    /** What is unclear, or what would be assumed otherwise. Required with `critical`. */
    assumption: text(140).optional(),
    tune: SurfaceTune.optional(),
  })
  .strict();
export type ChoicesSpec = z.infer<typeof ChoicesSpec>;

export const FORM_FIELD_TYPES = [
  'text',
  'long',
  'number',
  'range',
  'one',
  'many',
  'switch',
  'date',
  'time',
  'file',
] as const;
export type FormFieldType = (typeof FORM_FIELD_TYPES)[number];

/** The closed list of checks a field may carry. There is no regex and no expression from a model. */
export const FORM_CHECKS = ['required', 'min', 'max', 'length', 'one_of', 'email', 'url'] as const;

export const FormChecks = z
  .object({
    required: z.boolean().optional(),
    min: z.number().optional(),
    max: z.number().optional(),
    length: z.number().int().min(0).max(100_000).optional(),
    one_of: z.array(z.string().max(120)).max(50).optional(),
    email: z.boolean().optional(),
    url: z.boolean().optional(),
  })
  .strict();
export type FormChecks = z.infer<typeof FormChecks>;

export const FormField = z
  .object({
    id,
    label: text(40),
    type: z.string().max(20),
    value: z
      .union([z.string().max(2000), z.number(), z.boolean(), z.array(z.string().max(120)).max(50)])
      .optional(),
    /** For `one` and `many`: what can be picked. */
    options: z
      .array(SurfaceChoiceOption.pick({ id: true, label: true }))
      .max(50)
      .optional(),
    checks: FormChecks.optional(),
  })
  .strict();
export type FormField = z.infer<typeof FormField>;

/** Several small facts are needed at once. */
export const FormSpec = z
  .object({
    ask: text(200),
    fields: z.array(FormField).max(50),
    /** What pressing the button does, in the words of the thing that will happen ("Save the plan"). */
    submit: text(30),
    wait: z.boolean().optional(),
    irreversible: z.boolean().optional(),
    /** A decision that matters and that the person's words do not settle (so the form waits even on Auto). */
    critical: z.boolean().optional(),
    /** What is unclear, or what would be assumed otherwise. Required with `critical`. */
    assumption: text(140).optional(),
    /** The values used when nobody answers, by field id. Required with `wait`. */
    default: z.record(z.string(), z.unknown()).optional(),
  })
  .strict();
export type FormSpec = z.infer<typeof FormSpec>;

/** Two to five things across shared attributes, where the differences are the point. */
export const CompareSpec = z
  .object({
    title: text(60).optional(),
    items: z
      .array(
        z
          .object({
            id,
            label: text(40),
            /** One value for each attribute, in the attributes' order. */
            cells: z.array(text(80)).max(50),
          })
          .strict(),
      )
      .max(50),
    attributes: z.array(z.object({ id, label: text(40) }).strict()).max(50),
    note: text(140).optional(),
    /** Part B: the data from a view. Not drawn yet. */
    view: z.string().max(60).optional(),
    params: z.record(z.string(), z.unknown()).optional(),
  })
  .strict();
export type CompareSpec = z.infer<typeof CompareSpec>;

/** Something NVX Ancile can do next, offered rather than done. */
export const ActionSpec = z
  .object({
    title: text(60),
    why: text(140),
    actions: z
      .array(
        z
          .object({
            id,
            label: text(30),
            /** A registry action's id (the same ones the palette and the keys run). */
            action: z.string().max(80),
          })
          .strict(),
      )
      .max(50),
  })
  .strict();
export type ActionSpec = z.infer<typeof ActionSpec>;

/** What a model sends: a kind and, once it has read the guide, the spec. */
export const SurfaceCall = z.object({
  kind: z.string().min(1).max(60),
  spec: z.record(z.string(), z.unknown()).optional(),
});
export type SurfaceCall = z.infer<typeof SurfaceCall>;

/** A call that passed the checker. */
export type CheckedSurface =
  | { kind: 'choices'; spec: ChoicesSpec }
  | { kind: 'form'; spec: FormSpec }
  | { kind: 'compare'; spec: CompareSpec }
  | { kind: 'action'; spec: ActionSpec }
  | { kind: 'diagram'; spec: DiagramSpec }
  | { kind: 'plan'; spec: PlanSpecAny }
  | { kind: 'changes'; spec: ChangesSpec }
  | { kind: 'schedule'; spec: ScheduleSpec }
  | { kind: 'memory'; spec: MemorySpec }
  | { kind: 'compose'; spec: ComposeSpec } // CMP1
  | { kind: 'canvas'; spec: CanvasSpec } // CMP1b
  // DI3b: the data kinds name a view and its params; they never hold a row.
  | { kind: 'chart'; spec: ChartSpec }
  | { kind: 'table'; spec: TableSpec }
  | { kind: 'timeline'; spec: TimelineSpec }
  | { kind: 'figures'; spec: FiguresSpec };

export const SurfaceStatus = z.enum(['shown', 'waiting', 'answered', 'timed_out', 'dismissed']);
export type SurfaceStatus = z.infer<typeof SurfaceStatus>;

/** What the person sent back. Ids and values, never labels. */
export const SurfaceAnswer = z
  .object({
    /** An option id (`one`) or ids (`many`). */
    picked: z.union([id, z.array(id).max(50)]).optional(),
    /** Free text, when the choices allow it. */
    other: z.string().max(2000).optional(),
    /** The tune slider's value. */
    tune: z.number().optional(),
    /** A form's values, by field id. */
    values: z.record(z.string(), z.unknown()).optional(),
    /** The action a card's button pressed. */
    acted: id.optional(),
  })
  .strict();
export type SurfaceAnswer = z.infer<typeof SurfaceAnswer>;

export const SurfaceAnswerRequest = z.object({
  answer: SurfaceAnswer.optional(),
  /** The person closed the question without answering. */
  dismissed: z.boolean().optional(),
});
export type SurfaceAnswerRequest = z.infer<typeof SurfaceAnswerRequest>;

/** A press on one action of an action card: the card's own action id (not the registry id). */
export const SurfacePressRequest = z.object({ action_id: z.string().max(120) }).strict();
export type SurfacePressRequest = z.infer<typeof SurfacePressRequest>;

/** `outside`: A2UI from a file a person opened, an MCP server or an A2A agent (XP7). Never made by a model of ours. */
export const SurfaceSource = z.enum(['model', 'ancile', 'outside']);
export type SurfaceSource = z.infer<typeof SurfaceSource>;

/** Where a surface from outside came from. A name only: never an address, a key or content. */
export const SurfaceOrigin = z.discriminatedUnion('from', [
  z.object({ from: z.literal('file'), name: z.string().max(200) }),
  z.object({ from: z.literal('mcp'), server: z.string().max(120), tool: z.string().max(200).optional() }),
  z.object({ from: z.literal('a2a'), agent: z.string().max(200) }),
]);
export type SurfaceOrigin = z.infer<typeof SurfaceOrigin>;

/** A surface Core checked and kept, which an answer's block refers to by id. */
export const Surface = z.object({
  id: z.string().regex(/^sf_[a-z0-9]{16}$/),
  thread_id: z.string().nullable(),
  notebook_id: z.string().nullable(),
  run_id: z.string().nullable(),
  kind: z.string(),
  spec: z.record(z.string(), z.unknown()),
  catalog: z.number().int(),
  source: SurfaceSource,
  /** XP7: for a surface from outside, where it came from (named in its provenance line). */
  origin: SurfaceOrigin.nullish(),
  /** Made in a notebook that keeps its data on this computer: nothing about it goes to a cloud model. */
  private: z.boolean(),
  /** Its text came from, or the run that made it read, outside content: no act-class action. */
  tainted: z.boolean(),
  status: SurfaceStatus,
  /** True while the run is paused on it. */
  wait: z.boolean(),
  /** When a waiting question gives up and the default is used. */
  deadline: z.string().nullable(),
  /** True while an approval in the thread is open: the question waits behind it. */
  behind_gate: z.boolean().default(false),
  answer: SurfaceAnswer.nullable(),
  created_at: z.string(),
  answered_at: z.string().nullable(),
});
export type Surface = z.infer<typeof Surface>;

// The fence and the id's shape live in their own file (the Cockpit's first download reads them); re-exported here.
export { SURFACE_FENCE, SURFACE_ID };

/** The id of the surface a fenced block refers to, or null while it is still being written. */
export function surfaceIdOf(body: string): string | null {
  const t = body.trim();
  return SURFACE_ID.test(t) ? t : null;
}
