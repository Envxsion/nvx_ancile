/**
 * ------------------------------------------------------------------
 *  Title    |  The design contract
 *  Ref      |  DESIGN.md §13.10 · UR3
 *  ID       |  contracts
 * ------------------------------------------------------------------
 *  Purpose  |  What a feature says about itself so the system can draw
 *           |  the rest: its intent, sizes, states, signals, attention,
 *           |  motion, actions, settings, privacy, devices, material
 *           |  and gallery, plus the line the website tour shows. It is
 *           |  the only design work a feature does.
 *  How      |  A zod schema and its type: 13 fields in the order study
 *           |  23 draws them, a 14th (`showcase`) for the tour, and the
 *           |  shared states set as an enum. Every field is required,
 *           |  and "None" is written, never left out. Tier is never
 *           |  typed: `tierOf` works it out from `showcase.featureId`
 *           |  through PRO_FEATURES. The Cockpit's gallery reads a
 *           |  contract, draws every state it declares and fails the
 *           |  build for one it does not draw.
 *  Note     |  Names marked `proposed` are not in a registry yet (the
 *           |  terminal's topics, actions and settings arrive with it);
 *           |  every other topic, action and Pro feature is checked
 *           |  against its registry by the Cockpit's tests, not here,
 *           |  so this file imports only the registries it must.
 * ------------------------------------------------------------------
 */

import { z } from 'zod';
import { PRO_FEATURES, ProFeature } from './pro';

/* ---- the shared vocabulary ------------------------------------------------- */

/** Written wherever a field has nothing to say. Never blank, never missing. */
export const NONE = 'None' as const;
export const None = z.literal(NONE);

/** What a view does for the person (layout intent). */
export const DESIGN_INTENTS = ['read', 'write', 'watch', 'inspect', 'transient'] as const;
export const DesignIntent = z.enum(DESIGN_INTENTS);
export type DesignIntent = z.infer<typeof DesignIntent>;

/** The seven depth layers, 0 (ground) to 6 (hand). Layer 5 cannot be covered or restyled by anything. */
export const Layer = z.number().int().min(0).max(6);

/** Attention classes in the order the arbiter grants them. */
export const ATTENTION_CLASSES = ['safety', 'waiting', 'live', 'value', 'pride', 'other'] as const;
export const AttentionClass = z.enum(ATTENTION_CLASSES);
export type AttentionClass = z.infer<typeof AttentionClass>;

/** What a claim asks to draw. Glow, motion and toast are the bold ones: a view has one at a time. */
export const ATTENTION_KINDS = ['glow', 'badge', 'motion', 'toast', 'motif'] as const;
export const AttentionKind = z.enum(ATTENTION_KINDS);
export type AttentionKind = z.infer<typeof AttentionKind>;

/** The motion intents (docs/motion.md; the same ids as `INTENTS` in @nvx/aperture, which a test compares). */
export const MOTION_INTENTS = [
  'respond',
  'arrive',
  'withdraw',
  'lift',
  'acknowledge',
  'think',
  'stream',
  'handoff',
  'transform',
  'alert',
] as const;
export const MotionIntent = z.enum(MOTION_INTENTS);
export type MotionIntent = z.infer<typeof MotionIntent>;

/** Where an action is offered, and where a setting is shown. */
export const ACTION_DOORS = ['menu', 'quick-row', 'now', 'keystone', 'chip', 'key'] as const;
export const ActionDoor = z.enum(ACTION_DOORS);
export const SETTING_VIEWS = ['page', 'quick-settings', 'chip', 'keystone', 'tile-back'] as const;
export const SettingView = z.enum(SETTING_VIEWS);

/* ---- the shared states set ----------------------------------- */

/**
 * Every state a component may declare. `how` says who draws it:
 * - `story`: a state the component's story must show (a story state of this name, `na` does not count);
 * - `world`: Day and Night, which the gallery draws for every story already;
 * - `variant`: a fidelity the story asks for in `meta.variants` (Balanced is the default);
 * - `dial`: a setting or input the runner turns on and draws the whole story under.
 * `story` is the state's key in a story, when it is not the id in camelCase.
 */
export const SHARED_STATES = {
  // Interaction
  rest: { group: 'interaction', how: 'story' },
  hover: { group: 'interaction', how: 'story' },
  press: { group: 'interaction', how: 'story' },
  focus: { group: 'interaction', how: 'story' },
  selected: { group: 'interaction', how: 'story' },
  dragging: { group: 'interaction', how: 'story' },
  disabled: { group: 'interaction', how: 'story' },
  // Data
  loading: { group: 'data', how: 'story' },
  empty: { group: 'data', how: 'story' },
  'no-match': { group: 'data', how: 'story' },
  partial: { group: 'data', how: 'story' },
  error: { group: 'data', how: 'story' },
  'core-away': { group: 'data', how: 'story', story: 'offline' },
  stale: { group: 'data', how: 'story' },
  'a-lot-of-data': { group: 'data', how: 'story' },
  'hard-text': { group: 'data', how: 'story' },
  // Context
  'private-notebook': { group: 'context', how: 'story', story: 'private' },
  free: { group: 'context', how: 'story' },
  pro: { group: 'context', how: 'story' },
  presentation: { group: 'context', how: 'story' },
  day: { group: 'context', how: 'world' },
  night: { group: 'context', how: 'world' },
  performance: { group: 'context', how: 'variant' },
  balanced: { group: 'context', how: 'world' },
  beautiful: { group: 'context', how: 'variant' },
  'reduced-motion': { group: 'context', how: 'dial' },
  'high-contrast': { group: 'context', how: 'dial' },
  fine: { group: 'context', how: 'dial' },
  touch: { group: 'context', how: 'dial' },
  pen: { group: 'context', how: 'story' },
  'large-targets': { group: 'context', how: 'dial' },
  'size-class': { group: 'context', how: 'dial' },
} as const;
export type SharedState = keyof typeof SHARED_STATES;
export const SHARED_STATE_IDS = Object.keys(SHARED_STATES) as SharedState[];
export const SharedStateId = z.enum(SHARED_STATE_IDS as [SharedState, ...SharedState[]]);

const KEBAB = /^[a-z0-9]+(-[a-z0-9]+)*$/;
/** A state of the component's own (running, exit-non-zero): kebab-case, and not one of the shared ones. */
export const OwnStateId = z
  .string()
  .regex(KEBAB, 'a state id is kebab-case')
  .refine((s) => !(s in SHARED_STATES), 'that is a shared state: list it under `shared`');

/** `some-state` as a story key: `someState`. */
export const camelState = (id: string): string =>
  id.replace(/-([a-z0-9])/g, (_, c: string) => c.toUpperCase());

/** The key a story holds a state under: the shared state's own key, else the id in camelCase. */
export function storyKeyOf(state: string): string {
  const shared = SHARED_STATES[state as SharedState] as { story?: string } | undefined;
  return shared?.story ?? camelState(state);
}

/* ---- the fields ------------------------------------------------------------- */

const Text = z.string().trim().min(1, 'say it, or write "None"');
const Size = z.tuple([z.number().int().positive(), z.number().int().positive()]);
/** Names that are not in a registry yet are listed again under `proposed`, and the card shows them in italics. */
const Names = z.union([None, z.array(Text).min(1)]);

export const IntentAndLayer = z.object({ intent: DesignIntent, layer: Layer, note: Text });
export const Sizes = z.object({
  fine: z.object({ min: Size, ideal: Text }),
  touch: z.object({ min: Size, ideal: Text }),
});
export const GivesWay = z.object({
  /** Its parts in the order they hide as space shrinks. */
  order: z.array(Text).min(1),
  /** What never hides. */
  never: z.union([None, z.array(Text).min(1)]),
});
export const States = z.object({
  shared: z.array(SharedStateId).min(1),
  own: z.union([None, z.array(OwnStateId).min(1)]),
});
export const Signals = z.object({
  emits: Names,
  uses: Names,
  /** Topic names in `emits` or `uses` that no registry declares yet. */
  proposed: z.union([None, z.array(Text).min(1)]),
});
export const Attention = z.object({
  /** The class it claims under, or None for a component that never claims. */
  class: z.union([None, AttentionClass]),
  claims: Text,
});
export const Motion = z.union([None, z.array(MotionIntent).min(1)]);
export const ActionRef = z.object({
  id: Text,
  where: z.array(ActionDoor).min(1),
  /** Not in the action registry yet. */
  proposed: z.boolean().optional(),
});
export const SettingRef = z.object({
  row: Text,
  views: z.array(SettingView).min(1),
  proposed: z.boolean().optional(),
});
export const PrivacyAndTier = z.object({
  /** What a private notebook changes. */
  private: Text,
  /** What Pro adds, or None. The tier itself is worked out (`tierOf`). */
  proAdds: Text,
});
export const Devices = z.object({ tablet: Text, touch: Text, pen: Text });
export const Material = z.object({
  /** Described by material and light only. */
  rest: Text,
  motion: Text,
  performance: Text,
});
/** The text sizes the gallery draws every story at: the smallest dial profile, the default and the largest. */
export const TEXT_SIZES = ['min', 'normal', 'max'] as const;
export const TextSize = z.enum(TEXT_SIZES);

export const GalleryField = z.object({
  /** The story that draws this contract (a story id, `dir.kebab-name`). */
  story: z
    .string()
    .regex(/^[a-z0-9]+(-[a-z0-9]+)*(\.[a-z0-9]+(-[a-z0-9]+)*)+$/, 'a story id is dir.kebab-name'),
  /** Widths the gallery draws it at, in px. */
  widths: z.array(z.number().int().positive()).min(1),
  worlds: z.array(z.enum(['day', 'night'])).min(1),
  inputs: z.array(z.enum(['fine', 'touch', 'pen'])).min(1),
  /** The text sizes it is drawn at (DX5). Left out, all three: the dial profiles `min`, the default and `max`. */
  textSizes: z
    .array(TextSize)
    .min(1)
    .default([...TEXT_SIZES]),
});

/* ---- the component checklist (DX5) ------------------------------------------ */

/** The states a control or card nearly always has. Each is declared, or exempted with a reason. */
export const CORE_STATES = [
  'rest',
  'hover',
  'press',
  'focus',
  'disabled',
  'loading',
  'error',
  'empty',
] as const;
export type CoreState = (typeof CORE_STATES)[number];

/** The other checklist items a contract can be exempted from. `drawn:<key>` exempts one drawn state it does not declare. */
export const CHECKLIST_ITEMS = [...CORE_STATES, 'themes', 'widths', 'text-sizes'] as const;
const ExemptItem = z.union([
  z.enum(CHECKLIST_ITEMS),
  z
    .string()
    .regex(
      /^drawn:[a-zA-Z][a-zA-Z0-9]*$/,
      'an item is a core state, themes, widths, text-sizes or drawn:<state>',
    ),
]);
/** A reasoned exemption: the checklist item and why it does not apply to this component. */
export const ChecklistExemption = z.object({
  item: ExemptItem,
  reason: z.string().trim().min(12, 'say why, in 12 characters or more'),
});
export const Checklist = z.object({ exempt: z.array(ChecklistExemption) });
export type ChecklistExemption = z.infer<typeof ChecklistExemption>;
/** The line the website tour shows (SW1): bold, true, one line each. */
export const Showcase = z.object({
  name: Text,
  what: Text.max(140, 'one line'),
  how: Text.max(140, 'one line'),
  featureId: ProFeature.optional(),
});

/** The 13 fields, in the order the card shows them. */
export const CONTRACT_FIELDS = [
  { key: 'intent', label: 'Intent and layer' },
  { key: 'sizes', label: 'Sizes' },
  { key: 'givesWay', label: 'What gives way' },
  { key: 'states', label: 'States' },
  { key: 'signals', label: 'Signals' },
  { key: 'attention', label: 'Attention' },
  { key: 'motion', label: 'Motion' },
  { key: 'actions', label: 'Actions' },
  { key: 'settings', label: 'Settings' },
  { key: 'privacy', label: 'Privacy and tier' },
  { key: 'devices', label: 'Devices' },
  { key: 'material', label: 'Material and motif' },
  { key: 'gallery', label: 'Gallery' },
] as const;

export const DesignContract = z.object({
  /** `dir.kebab-name`, unique: fact-check.verdict, terminal.tile. */
  id: z
    .string()
    .regex(/^[a-z0-9]+(-[a-z0-9]+)*(\.[a-z0-9]+(-[a-z0-9]+)*)+$/, 'a contract id is dir.kebab-name'),
  name: Text,
  /** The words the "?" mark shows. */
  help: Text,
  intent: IntentAndLayer,
  sizes: Sizes,
  givesWay: GivesWay,
  states: States,
  signals: Signals,
  attention: Attention,
  motion: Motion,
  actions: z.union([None, z.array(ActionRef).min(1)]),
  settings: z.union([None, z.array(SettingRef).min(1)]),
  privacy: PrivacyAndTier,
  devices: Devices,
  material: Material,
  gallery: GalleryField,
  showcase: Showcase,
  /** Reasoned exemptions from the component checklist (DX5). Absent: the whole checklist applies. */
  checklist: Checklist.optional(),
});
export type DesignContract = z.infer<typeof DesignContract>;
/** What an author writes: the same thing, checked on the way in by `defineContract`. */
export type DesignContractInput = z.input<typeof DesignContract>;

export type Tier = 'free' | 'pro';

/** Free or Pro, from the feature the contract names. Never typed by hand. */
export function tierOf(c: Pick<DesignContract, 'showcase'>): Tier {
  const id = c.showcase.featureId;
  return id && (PRO_FEATURES as readonly string[]).includes(id) ? 'pro' : 'free';
}

/** Every state a contract declares, shared first, then its own, as ids. */
export function declaredStates(c: Pick<DesignContract, 'states'>): string[] {
  return [...c.states.shared, ...(c.states.own === NONE ? [] : c.states.own)];
}

/** One line per website tile: what the site reads from `showcase.json`. */
export interface ShowcaseEntry {
  id: string;
  name: string;
  what: string;
  how: string;
  tier: Tier;
}

export function showcaseOf(c: DesignContract): ShowcaseEntry {
  return { id: c.id, name: c.showcase.name, what: c.showcase.what, how: c.showcase.how, tier: tierOf(c) };
}

/* ---- the checklist, as a check (DX5) ------------------------------------------ */

export interface ChecklistGap {
  /** The item: a core state, `themes`, `widths`, `text-sizes` or `drawn:<key>`. */
  item: string;
  /** What is missing, and the two ways to fix it. */
  why: string;
}

const kebab = (key: string): string => key.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`);

/** The contract's state id for a story state key (`offline` is `core-away`, `noKey` is `no-key`). */
export function stateIdOfKey(key: string): string {
  const shared = (Object.keys(SHARED_STATES) as SharedState[]).find((id) => storyKeyOf(id) === key);
  return shared ?? kebab(key);
}

/**
 * What a contract lacks of the component checklist (DX5): each core state declared or exempted, both worlds, at
 * least two widths (its minimum and a roomier one), three text sizes, and every state its story draws declared.
 * `drawn` is the story's states that are not `na` (their keys). Empty when the contract keeps the checklist.
 */
export function checklistGaps(
  c: Pick<DesignContract, 'states' | 'gallery' | 'checklist'>,
  drawn: readonly string[],
): ChecklistGap[] {
  const exempt = new Set((c.checklist?.exempt ?? []).map((e) => e.item));
  const declared = new Set(declaredStates(c));
  const gaps: ChecklistGap[] = [];
  const need = (item: string, ok: boolean, why: string) => {
    if (!ok && !exempt.has(item)) gaps.push({ item, why });
  };
  for (const s of CORE_STATES)
    need(
      s,
      declared.has(s),
      `${s} is neither declared in states nor exempted. Declare it (and draw it), or add { item: '${s}', reason } to checklist.exempt.`,
    );
  need(
    'themes',
    c.gallery.worlds.includes('day') && c.gallery.worlds.includes('night'),
    'gallery.worlds does not draw both Day and Night. Add the missing world, or exempt "themes" with a reason.',
  );
  need(
    'widths',
    new Set(c.gallery.widths).size >= 2,
    'gallery.widths draws one width. Draw its minimum and a roomier one, or exempt "widths" with a reason.',
  );
  need(
    'text-sizes',
    TEXT_SIZES.every((t) => c.gallery.textSizes.includes(t)),
    'gallery.textSizes leaves out one of min, normal and max. Draw all three, or exempt "text-sizes" with a reason.',
  );
  for (const key of drawn) {
    const id = stateIdOfKey(key);
    need(
      `drawn:${key}`,
      declared.has(id) || (CORE_STATES as readonly string[]).includes(id),
      `the story draws "${key}" and the contract does not declare it (as "${id}"). Declare it, or exempt "drawn:${key}" with a reason.`,
    );
  }
  return gaps;
}
