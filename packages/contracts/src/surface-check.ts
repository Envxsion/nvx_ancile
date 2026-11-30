/**
 * ------------------------------------------------------------------
 *  Title    |  Surface checker
 *  Ref      |  roadmap DI1, GU1 · spec DI3 §3, §4, §8
 *  ID       |  contracts
 * ------------------------------------------------------------------
 *  Purpose  |  Say, exactly and the same way every time, whether a
 *           |  surface earns its place and what is wrong with it, so a
 *           |  model can fix it once and the Cockpit never draws a
 *           |  broken one. The first defence is the catalogue (there
 *           |  is nothing decorative to write); this is the second.
 *  How      |  checkSurface({ kind, spec }, context) parses the shape
 *           |  (an unknown field is named, never dropped), then tests
 *           |  the rules of that kind and the general ones: limits,
 *           |  ids, text that is not safe to draw, Markdown or HTML in
 *           |  a field, a yes or no from a model, a secret field, a
 *           |  label that reads like the gate, an action that is not
 *           |  in the registry, three cards an answer. Every refusal
 *           |  is one plain sentence that says what to do instead. No
 *           |  model is called. The same code runs in Core (the tool)
 *           |  and the Cockpit (before drawing).
 *  Note     |  Part A: choices, form, compare, action; a diagram is
 *           |  checked by the diagram checker. Part B's data kinds
 *           |  (chart, table, timeline, figures) are checked in
 *           |  surface-check-views.ts: the view and its params; the
 *           |  rules that need the data run in Core after the view
 *           |  answers.
 * ------------------------------------------------------------------
 */

import type { z } from 'zod';
import { checkDiagram, type DiagramProblem } from './diagram-check';
import { hasUnsafeText } from './diagram-text';
import {
  ActionSpec,
  type CheckedSurface,
  ChoicesSpec,
  CompareSpec,
  FORM_FIELD_TYPES,
  FormSpec,
  PREVIEW_KEYS,
  PREVIEW_LAYOUTS,
  PREVIEW_TYPE_SIZES,
  SURFACE_LIMITS,
  SURFACE_LOCAL_ID,
  SurfaceCall,
  type SurfacePreview,
} from './surface';
import { AVAILABLE_SURFACE_KINDS, isSurfaceKind } from './surface-catalog';
import { checkDataKind, isViewKind, specFor } from './surface-check-views';
import { type CanvasProblemCode, CanvasSpec, checkCanvas } from './surface-kinds/canvas';
import { ChangesSpec, checkChanges, normaliseChanges } from './surface-kinds/changes';
import { type ComposeProblemCode, ComposeSpecAny, checkCompose } from './surface-kinds/compose';
import { checkMemory, type MemoryProblemCode, MemorySpec } from './surface-kinds/memory';
import { checkPlan, normalisePlan, PlanSpecAny } from './surface-kinds/plan';
import type { KindRules } from './surface-kinds/rules';
import { checkSchedule, type ScheduleProblemCode, ScheduleSpec } from './surface-kinds/schedule';
import type { ViewLookup } from './surface-views';

export type SurfaceProblemCode =
  | 'shape'
  | 'kind_unknown'
  | 'kind_not_yet'
  | 'view_not_yet'
  | 'view_unknown'
  | 'view_kind'
  | 'param_invalid'
  | 'mark_unfit'
  | 'question_unfit'
  | 'question_later'
  | 'lead_unknown'
  | 'split_unknown'
  | 'column_unknown'
  | 'columns_count'
  | 'sort_unknown'
  | 'no_data'
  | 'one_value'
  | 'all_equal'
  | 'few_points'
  | 'too_many_series'
  | 'nothing_to_compare'
  | 'too_big'
  | 'too_many_parts'
  | 'unknown_field'
  | 'check_unknown'
  | 'text_too_long'
  | 'unsafe_text'
  | 'markup'
  | 'symbols_only'
  | 'bad_id'
  | 'duplicate_id'
  | 'duplicate_option'
  | 'options_count'
  | 'yes_no'
  | 'default_missing'
  | 'assumption_missing'
  | 'default_unknown'
  | 'preview_shape'
  | 'preview_value'
  | 'tune_range'
  | 'fields_count'
  | 'field_type'
  | 'field_options'
  | 'secret_field'
  | 'approval_label'
  | 'compare_size'
  | 'compare_cells'
  | 'compare_same'
  | 'action_count'
  | 'action_unknown'
  | 'action_destructive_first'
  | 'too_many_cards'
  | CanvasProblemCode
  | ScheduleProblemCode
  | ComposeProblemCode
  | MemoryProblemCode
  | DiagramProblem['code'];

export interface SurfaceProblem {
  code: SurfaceProblemCode;
  /** One plain sentence: what is wrong and what to do. */
  message: string;
  /** The field it is about, as a path (`options[1].label`). */
  where?: string;
}

export type SurfaceCheck =
  | { ok: true; call: CheckedSurface }
  | { ok: false; problems: SurfaceProblem[]; more: number };

/** What the checker may know that the call cannot say. */
export interface SurfaceCheckContext {
  /** The action registry: with it, an action that is not in the registry is refused. */
  actions?: { has(id: string): boolean; destructive(id: string): boolean };
  /** The run read outside content (a page, a file, a tool's output). No rule refuses on it; the card says so and each press asks the gate. */
  tainted?: boolean;
  /** Surfaces this answer already holds. */
  earlier?: readonly { kind: string }[];
  /** A person wrote this (a flow's Ask node): a yes or no is theirs to ask. */
  byPerson?: boolean;
  /** The views a data kind may name. Absent: the ones the catalogue ships with. */
  views?: ViewLookup;
}

/** The most problems one answer lists; the rest are counted. */
export const SURFACE_MAX_PROBLEMS = 20;

/** DI3e: kinds a run keeps live while it works. They are exempt from the cards-an-answer limit (and do not count in it). */
const LIVE_KINDS: ReadonlySet<string> = new Set(['plan', 'changes']);

const L = SURFACE_LIMITS;
export const SECRET_WORDS =
  /\b(passwords?|passphrases?|passcodes?|secrets?|api[ _-]?keys?|private[ _-]?keys?|secret[ _-]?keys?|access[ _-]?tokens?|auth(?:orisation|orization)?[ _-]?tokens?|bearer[ _-]?tokens?|credit[ _-]?cards?|card[ _-]?numbers?|cvv|cvc|pin[ _-]?codes?)\b/i;
const SECRET_TYPES = /pass|secret|key|card|token|pin\b/i;
export const APPROVAL =
  /\b(approve[sd]?|approval|allow(?:s|ed)?|grant(?:s|ed)?|authori[sz]e[sd]?|permit(?:s|ted)?)\b/i;
const HTML = /<\/?[A-Za-z][^>]*>/;
const MD_LINK = /\[[^\]]*\]\([^)]*\)/;
const MD_BOLD = /(\*\*|__)[^*_\n]+(\*\*|__)/;
const MD_HEAD = /^\s{0,3}#{1,6}\s/m;
const YES = new Set([
  'yes',
  'yeah',
  'yep',
  'sure',
  'ok',
  'okay',
  'go ahead',
  'proceed',
  'continue',
  'accept',
  'agree',
  'confirm',
  'do it',
  'true',
  'yes please',
  'approve',
  'allow',
]);
const NO = new Set([
  'no',
  'nope',
  'cancel',
  'decline',
  'deny',
  'reject',
  'stop',
  "don't",
  'do not',
  'false',
  'no thanks',
  'not now',
  'skip',
]);
const PREVIEW_TOKEN = /^[a-z][a-z0-9.-]{0,38}$/;
const PREVIEW_COLOUR = /^#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;
const FONT = /^[\p{L}\p{N} _.-]{1,60}$/u;
const MOTION = /^[a-z][a-z0-9-]{0,39}$/;

const q = (s: string) => `"${s.length > 40 ? `${s.slice(0, 37)}...` : s}"`;
const norm = (s: string) =>
  s
    .trim()
    .toLowerCase()
    .replace(/[\s]+/g, ' ')
    .replace(/[.!?]+$/, '');
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;

const pathOf = (path: readonly PropertyKey[]): string =>
  path.map((p, n) => (typeof p === 'number' ? `[${p}]` : n ? `.${String(p)}` : String(p))).join('');

type Out = SurfaceProblem[];

/** `critical` says why a question may stop a run on Auto, so it must say what is unclear or what would be assumed. */
function criticalRule(
  out: Out,
  spec: { critical?: boolean | undefined; assumption?: string | undefined },
): void {
  textRule(out, spec.assumption, 'assumption', L.assumption);
  if (spec.critical === true && !spec.assumption?.trim())
    out.push({
      code: 'assumption_missing',
      where: 'assumption',
      message: `assumption: critical needs a short assumption (up to ${L.assumption} characters): what is unclear, or what you would assume otherwise. If it is a minor ambiguity, drop critical, decide and say what you assumed.`,
    });
}

/** Text rules every string a person will read goes through. */
function textRule(out: Out, value: string | undefined, where: string, limit: number, label = false): void {
  if (value === undefined) return;
  if (value.length > limit)
    out.push({
      code: 'text_too_long',
      where,
      message: `${where}: ${value.length} characters, and the limit is ${limit}. Shorten it.`,
    });
  if (hasUnsafeText(value))
    out.push({
      code: 'unsafe_text',
      where,
      message: `${where}: remove the control or direction-override characters. Send plain text.`,
    });
  if (
    HTML.test(value) ||
    MD_LINK.test(value) ||
    MD_BOLD.test(value) ||
    MD_HEAD.test(value) ||
    value.includes('`')
  )
    out.push({
      code: 'markup',
      where,
      message: `${where}: this is drawn as plain text, so Markdown and HTML are not read. Write it without them.`,
    });
  if (label && value.trim() && !/[\p{L}\p{N}]/u.test(value))
    out.push({ code: 'symbols_only', where, message: `${where}: a label needs words, not only symbols.` });
}

/** What the kinds in their own files (surface-kinds/) borrow from this checker. */
const KIND_RULES: KindRules = { text: textRule, secret: SECRET_WORDS };

function idRule(out: Out, ids: string[], where: string): void {
  const seen = new Set<string>();
  ids.forEach((id, i) => {
    if (id.length > L.id || !SURFACE_LOCAL_ID.test(id))
      out.push({
        code: 'bad_id',
        where: `${where}[${i}].id`,
        message: `${where}[${i}].id ${q(id)}: use letters, digits and _ . : - only, up to ${L.id} characters.`,
      });
    if (seen.has(id))
      out.push({
        code: 'duplicate_id',
        where: `${where}[${i}].id`,
        message: `${where}[${i}].id ${q(id)} is used twice. Give each its own id.`,
      });
    seen.add(id);
  });
}

function previewRule(out: Out, p: SurfacePreview, where: string): void {
  const keys = PREVIEW_KEYS.filter((k) => p[k] !== undefined);
  if (keys.length !== 1 || (p.ms !== undefined && p.motion === undefined)) {
    out.push({
      code: 'preview_shape',
      where,
      message: `${where}: a preview names exactly one of ${PREVIEW_KEYS.join(', ')} (ms goes with motion). Send one.`,
    });
    return;
  }
  const bad = (what: string) => out.push({ code: 'preview_value', where, message: `${where}: ${what}` });
  if (p.motion !== undefined && !MOTION.test(p.motion))
    bad('motion is an Aperture intent name, "fade" or "none".');
  if (p.layout !== undefined && !(PREVIEW_LAYOUTS as readonly string[]).includes(p.layout))
    bad(`layout is one of ${PREVIEW_LAYOUTS.join(', ')}.`);
  if (p.type) {
    if (!(PREVIEW_TYPE_SIZES as readonly number[]).includes(p.type.size))
      bad(`type size is one of ${PREVIEW_TYPE_SIZES.join(', ')}.`);
    if (!FONT.test(p.type.font)) bad('type font is a font name, up to 60 characters.');
  }
  if (p.swatch) {
    if (p.swatch.length > L.swatches) bad(`a swatch holds at most ${L.swatches} colours.`);
    for (const s of p.swatch)
      if (!PREVIEW_TOKEN.test(s) && !PREVIEW_COLOUR.test(s))
        bad(`swatch ${q(s)} is a token name or a hex colour such as #12ab34.`);
  }
  if (p.text !== undefined) textRule(out, p.text, `${where}.text`, L.previewText);
  if (p.diagram !== undefined && !/^dg_[a-z0-9]{16}$/.test(p.diagram))
    bad('diagram is the id of a diagram Ancile holds.');
  if (p.image !== undefined && !/^[a-z]{2,4}_[a-z0-9]{8,32}$/.test(p.image))
    bad('image is the id of an image Ancile holds.');
}

function checkChoices(spec: ChoicesSpec, ctx: SurfaceCheckContext, out: Out): number {
  textRule(out, spec.ask, 'ask', L.ask);
  const n = spec.options.length;
  if (n < L.optionsMin || n > L.optionsMax)
    out.push({
      code: 'options_count',
      where: 'options',
      message: `options: ${n} given, and a question needs ${L.optionsMin} to ${L.optionsMax}. ${n < L.optionsMin ? 'Ask it in words, or add the real alternatives.' : 'Keep the ones that matter.'}`,
    });
  idRule(
    out,
    spec.options.map((o) => o.id),
    'options',
  );
  const labels = new Map<string, number>();
  let previews = 0;
  spec.options.forEach((o, i) => {
    textRule(out, o.label, `options[${i}].label`, L.optionLabel, true);
    textRule(out, o.note, `options[${i}].note`, L.note);
    if (o.preview) {
      previews += 1;
      previewRule(out, o.preview, `options[${i}].preview`);
    }
    const k = norm(o.label);
    if (labels.has(k))
      out.push({
        code: 'duplicate_option',
        where: `options[${i}].label`,
        message: `options[${i}] ${q(o.label)} reads the same as options[${labels.get(k)}]. Give each option its own wording, or drop one.`,
      });
    else labels.set(k, i);
  });
  if (n === 2 && !ctx.byPerson) {
    const [a, b] = spec.options.map((o) => norm(o.label));
    if ((YES.has(a as string) && NO.has(b as string)) || (NO.has(a as string) && YES.has(b as string)))
      out.push({
        code: 'yes_no',
        where: 'options',
        message:
          'A yes or no question is refused. Decide and say what you assumed. If it needs permission, the tool call itself will ask.',
      });
  }
  const ids = new Set(spec.options.map((o) => o.id));
  if (spec.wait && spec.default === undefined)
    out.push({
      code: 'default_missing',
      where: 'default',
      message:
        'default: a question that waits needs a default (an option id), used if nobody answers in time.',
    });
  criticalRule(out, spec);
  if (spec.default !== undefined) {
    const d = Array.isArray(spec.default) ? spec.default : [spec.default];
    if ((Array.isArray(spec.default) && spec.pick !== 'many') || d.some((x) => !ids.has(x)))
      out.push({
        code: 'default_unknown',
        where: 'default',
        message: `default ${q(d.join(', '))} is not an option id${Array.isArray(spec.default) && spec.pick !== 'many' ? ' (one id, unless pick is "many")' : ''}. Use the id of one of the options.`,
      });
  }
  if (spec.tune) {
    const t = spec.tune;
    textRule(out, t.label, 'tune.label', L.optionLabel, true);
    if (
      !(t.min < t.max) ||
      t.value < t.min ||
      t.value > t.max ||
      (t.step !== undefined && t.step > t.max - t.min)
    )
      out.push({
        code: 'tune_range',
        where: 'tune',
        message: 'tune: min must be less than max, and value must sit between them.',
      });
  }
  return n + previews + (spec.tune ? 1 : 0);
}

function checkForm(spec: FormSpec, out: Out): number {
  textRule(out, spec.ask, 'ask', L.ask);
  textRule(out, spec.submit, 'submit', L.submit, true);
  if (APPROVAL.test(spec.submit))
    out.push({
      code: 'approval_label',
      where: 'submit',
      message: `submit ${q(spec.submit)} reads like an approval, and only the permission prompt asks for one. Say what happens ("Save the plan").`,
    });
  const n = spec.fields.length;
  if (n < L.fieldsMin || n > L.fieldsMax)
    out.push({
      code: 'fields_count',
      where: 'fields',
      message:
        n < L.fieldsMin
          ? 'fields: a form of one field is refused. Ask this in words, or as choices.'
          : `fields: ${n} given, and a form holds at most ${L.fieldsMax}. Ask for the ones that matter now.`,
    });
  idRule(
    out,
    spec.fields.map((f) => f.id),
    'fields',
  );
  let parts = n;
  spec.fields.forEach((f, i) => {
    const w = `fields[${i}]`;
    textRule(out, f.label, `${w}.label`, L.fieldLabel, true);
    const typeOk = (FORM_FIELD_TYPES as readonly string[]).includes(f.type);
    if (!typeOk)
      out.push({
        code: 'field_type',
        where: `${w}.type`,
        message: `${w}.type ${q(f.type)} is not a field type. Types: ${FORM_FIELD_TYPES.join(', ')}.`,
      });
    if (SECRET_WORDS.test(f.label) || SECRET_WORDS.test(f.id) || (!typeOk && SECRET_TYPES.test(f.type)))
      out.push({
        code: 'secret_field',
        where: w,
        message: `${w}: NVX Ancile never asks for a secret in a form. Send the person to Settings › Models.`,
      });
    if (f.type === 'one' || f.type === 'many') {
      const c = f.options?.length ?? 0;
      parts += c;
      if (c < 2 || c > L.fieldOptionsMax)
        out.push({
          code: 'field_options',
          where: `${w}.options`,
          message: `${w}.options: a ${f.type} field needs 2 to ${L.fieldOptionsMax} options, and has ${c}.`,
        });
      f.options?.forEach((o, j) => {
        textRule(out, o.label, `${w}.options[${j}].label`, L.optionLabel, true);
      });
    }
  });
  const ids = new Set(spec.fields.map((f) => f.id));
  if (spec.wait && spec.default === undefined)
    out.push({
      code: 'default_missing',
      where: 'default',
      message:
        'default: a form that waits needs default values (by field id), used if nobody answers in time.',
    });
  criticalRule(out, spec);
  if (spec.default !== undefined) {
    const stray = Object.keys(spec.default).filter((k) => !ids.has(k));
    if (stray.length)
      out.push({
        code: 'default_unknown',
        where: 'default',
        message: `default names ${stray.map(q).join(', ')}, which are not field ids. Use the ids of the fields.`,
      });
  }
  return parts;
}

function checkCompare(spec: CompareSpec, out: Out): number {
  if (spec.view !== undefined)
    out.push({
      code: 'view_not_yet',
      where: 'view',
      message: 'view: data from a view is not drawn yet. Write the items and cells yourself.',
    });
  textRule(out, spec.title, 'title', L.title);
  textRule(out, spec.note, 'note', L.note);
  const ni = spec.items.length;
  const na = spec.attributes.length;
  if (ni < L.compareItemsMin || ni > L.compareItemsMax || na < L.compareAttrsMin || na > L.compareAttrsMax)
    out.push({
      code: 'compare_size',
      where: 'items',
      message: `A comparison needs ${L.compareItemsMin} to ${L.compareItemsMax} items and ${L.compareAttrsMin} to ${L.compareAttrsMax} attributes, and this has ${ni} by ${na}. ${ni < L.compareItemsMin || na < L.compareAttrsMin ? 'Write it as a sentence.' : 'Keep the ones that differ.'}`,
    });
  idRule(
    out,
    spec.items.map((i) => i.id),
    'items',
  );
  idRule(
    out,
    spec.attributes.map((a) => a.id),
    'attributes',
  );
  let cellsOk = true;
  spec.attributes.forEach((a, i) => {
    textRule(out, a.label, `attributes[${i}].label`, L.fieldLabel, true);
  });
  spec.items.forEach((it, i) => {
    textRule(out, it.label, `items[${i}].label`, L.optionLabel, true);
    it.cells.forEach((c, j) => {
      textRule(out, c, `items[${i}].cells[${j}]`, L.cell);
    });
    if (it.cells.length !== na) {
      cellsOk = false;
      out.push({
        code: 'compare_cells',
        where: `items[${i}].cells`,
        message: `${q(it.label)} has ${plural(it.cells.length, 'cell')} for ${plural(na, 'attribute')}. Give one value for each attribute, in the attributes' order.`,
      });
    }
  });
  if (cellsOk && ni >= 2 && na >= 1) {
    const differs = spec.attributes.some(
      (_, j) => new Set(spec.items.map((it) => norm(it.cells[j] ?? ''))).size > 1,
    );
    if (!differs)
      out.push({
        code: 'compare_same',
        where: 'items',
        message: 'Nothing differs between these, so a comparison shows nothing. Say so in a sentence.',
      });
  }
  return ni + na;
}

function checkAction(spec: ActionSpec, ctx: SurfaceCheckContext, out: Out): number {
  textRule(out, spec.title, 'title', L.title);
  textRule(out, spec.why, 'why', L.why);
  const n = spec.actions.length;
  if (n < 1 || n > L.actionsMax)
    out.push({
      code: 'action_count',
      where: 'actions',
      message: `actions: ${n} given, and a card offers 1 to ${L.actionsMax}. Offer the ones that matter.`,
    });
  idRule(
    out,
    spec.actions.map((a) => a.id),
    'actions',
  );
  // After outside content a card is allowed: it carries SURFACE_TAINTED_LINE, shows what each press runs, and
  // every press asks the permission gate with the run's taint. Only a destructive first action is still refused.
  spec.actions.forEach((a, i) => {
    const w = `actions[${i}]`;
    textRule(out, a.label, `${w}.label`, L.actionLabel, true);
    if (APPROVAL.test(a.label))
      out.push({
        code: 'approval_label',
        where: `${w}.label`,
        message: `${w}.label ${q(a.label)} reads like the permission prompt. Say what the action does ("Open settings").`,
      });
    if (ctx.actions) {
      if (!ctx.actions.has(a.action))
        out.push({
          code: 'action_unknown',
          where: `${w}.action`,
          message: `${w}.action ${q(a.action)} is not an action NVX Ancile has. Offer only an action from the registry.`,
        });
      else if (i === 0 && ctx.actions.destructive(a.action))
        out.push({
          code: 'action_destructive_first',
          where: `${w}.action`,
          message: `${w}: a destructive action is never the first one offered. Put the safe action first.`,
        });
    }
  });
  return n;
}

function shapeProblems(error: z.ZodError, kind: string): Out {
  return error.issues.slice(0, SURFACE_MAX_PROBLEMS + 1).map((i): SurfaceProblem => {
    const where = pathOf(i.path);
    if (i.code === 'unrecognized_keys') {
      const keys = (i as unknown as { keys: string[] }).keys.map(q).join(', ');
      if (where.endsWith('checks'))
        return {
          code: 'check_unknown',
          where,
          message: `${where} has no check ${keys}. Checks are required, min, max, length, one_of, email and url; there is no regex or expression.`,
        };
      return {
        code: 'unknown_field',
        where: where || undefined,
        message: `${where ? `${where} has` : `${kind} has`} no field ${keys}. NVX Ancile decides how it looks; send only the fields in the guide.`,
      };
    }
    return {
      code: 'shape',
      where: where || undefined,
      message: `${where || 'The spec'}: ${i.message}. Read the guide for ${kind} (call with the kind alone) and send the spec again.`,
    };
  });
}

const ENCODER = new TextEncoder();

/** Check a call. Pure: the same input and context always give the same answer. */
export function checkSurface(input: unknown, ctx: SurfaceCheckContext = {}): SurfaceCheck {
  const fail = (problems: Out): SurfaceCheck => ({
    ok: false,
    problems: problems.slice(0, SURFACE_MAX_PROBLEMS),
    more: Math.max(0, problems.length - SURFACE_MAX_PROBLEMS),
  });
  const call = SurfaceCall.safeParse(input);
  if (!call.success)
    return fail([
      {
        code: 'shape',
        message: 'Send an object with a kind and a spec: { "kind": "choices", "spec": { ... } }.',
      },
    ]);
  const { kind } = call.data;
  // DI3e: a plan and the changes of a run are read in the words models already use (surface-kinds/plan.ts, changes.ts).
  const spec =
    call.data.spec && LIVE_KINDS.has(kind)
      ? (kind === 'plan' ? normalisePlan : normaliseChanges)(structuredClone(call.data.spec), [])
      : call.data.spec;
  if (!isSurfaceKind(kind))
    return fail([
      {
        code: 'kind_unknown',
        where: 'kind',
        message: `${q(kind)} is not a kind. The kinds are ${AVAILABLE_SURFACE_KINDS.join(', ')}. Send "?" as the kind for the index.`,
      },
    ]);
  if (!AVAILABLE_SURFACE_KINDS.includes(kind))
    return fail([
      {
        code: 'kind_not_yet',
        where: 'kind',
        message: `${kind} is not drawn yet. Say it in words, or use one of ${AVAILABLE_SURFACE_KINDS.join(', ')}.`,
      },
    ]);
  if (!spec)
    return fail([
      {
        code: 'shape',
        where: 'spec',
        message: 'Send the spec too. Call with the kind alone to read its guide.',
      },
    ]);
  if (kind !== 'compose' && kind !== 'canvas' && ENCODER.encode(JSON.stringify(spec)).length > L.specBytes)
    return fail([
      {
        code: 'too_big',
        where: 'spec',
        message: 'Bind this to a view, or attach it as a file. A surface spec is at most 8 KB.',
      },
    ]);
  // DI3e: a plan and the changes a run made live beside the one surface of an answer, as they are not asked for.
  if (
    !LIVE_KINDS.has(kind) &&
    (ctx.earlier?.filter((e) => !LIVE_KINDS.has(e.kind)).length ?? 0) >= L.perAnswer
  )
    return fail([
      {
        code: 'too_many_cards',
        message: `${plural(L.perAnswer, 'card')} an answer at most. Keep the ones that matter and say the rest in words.`,
      },
    ]);

  // CMP1: a card the model lays out. A block that cannot be drawn is text with its reason; its caps are its own.
  if (kind === 'compose') {
    const parsed = ComposeSpecAny.safeParse(spec);
    if (!parsed.success) return fail(shapeProblems(parsed.error, kind));
    const c = checkCompose(parsed.data, {
      ...(ctx.actions && { actions: ctx.actions }),
      ...(ctx.tainted && { tainted: true }),
    });
    return c.ok ? { ok: true, call: { kind: 'compose', spec: c.spec } } : fail(c.problems);
  }

  if (kind === 'diagram') {
    const d = checkDiagram(spec);
    return d.ok
      ? { ok: true, call: { kind: 'diagram', spec: d.spec } }
      : { ok: false, problems: d.problems.slice(0, SURFACE_MAX_PROBLEMS), more: d.more };
  }

  const schemas: Record<string, z.ZodType> = {
    choices: ChoicesSpec,
    form: FormSpec,
    compare: CompareSpec,
    action: ActionSpec,
    plan: PlanSpecAny,
    changes: ChangesSpec,
    schedule: ScheduleSpec, // DI3f
    memory: MemorySpec, // DI3f
    canvas: CanvasSpec, // CMP1b
  };
  const schema = isViewKind(kind) ? specFor(kind) : (schemas[kind] as z.ZodType);
  const parsed = schema.safeParse(spec);
  if (!parsed.success) return fail(shapeProblems(parsed.error, kind));

  const out: Out = [];
  let parts = 0;
  let checked: CheckedSurface;
  switch (kind) {
    case 'chart':
    case 'table':
    case 'timeline':
    case 'figures':
      parts = checkDataKind(kind, parsed.data as Record<string, unknown>, ctx, out, textRule).parts;
      checked = { kind, spec: parsed.data } as CheckedSurface;
      break;
    case 'choices':
      parts = checkChoices(parsed.data as ChoicesSpec, ctx, out);
      checked = { kind, spec: parsed.data as ChoicesSpec };
      break;
    case 'form':
      parts = checkForm(parsed.data as FormSpec, out);
      checked = { kind, spec: parsed.data as FormSpec };
      break;
    case 'compare':
      parts = checkCompare(parsed.data as CompareSpec, out);
      checked = { kind, spec: parsed.data as CompareSpec };
      break;
    case 'plan': {
      const p = checkPlan(parsed.data as PlanSpecAny, out);
      parts = p.parts;
      checked = { kind, spec: p.spec };
      break;
    }
    case 'changes':
      parts = checkChanges(parsed.data as ChangesSpec, out);
      checked = { kind, spec: parsed.data as ChangesSpec };
      break;
    case 'schedule': // DI3f
      parts = checkSchedule(parsed.data as ScheduleSpec, KIND_RULES, out);
      checked = { kind, spec: parsed.data as ScheduleSpec };
      break;
    case 'memory': // DI3f
      parts = checkMemory(parsed.data as MemorySpec, KIND_RULES, out);
      checked = { kind, spec: parsed.data as MemorySpec };
      break;
    case 'canvas': // CMP1b
      parts = checkCanvas(parsed.data as CanvasSpec, KIND_RULES, out);
      checked = { kind, spec: parsed.data as CanvasSpec };
      break;
    default:
      parts = checkAction(parsed.data as ActionSpec, ctx, out);
      checked = { kind: 'action', spec: parsed.data as ActionSpec };
  }
  if (parts > L.parts)
    out.push({
      code: 'too_many_parts',
      message: `This has ${parts} parts, and a surface holds at most ${L.parts}. Bind it to a view, or ask for less.`,
    });
  return out.length ? fail(out) : { ok: true, call: checked };
}

/** The problems as the plain list a model reads, one line each. */
export function surfaceProblemsText(c: Extract<SurfaceCheck, { ok: false }>): string {
  const lines = c.problems.map((p) => `- ${p.message}`);
  if (c.more) lines.push(`- and ${c.more} more`);
  return lines.join('\n');
}
