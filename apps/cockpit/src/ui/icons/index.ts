/**
 * ------------------------------------------------------------------
 *  Title    |  The icon family
 *  Ref      |  D13 · DX1 section 15 · ui/Icon.tsx (the component)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Every glyph, in one typed list, one file per family:
 *           |  actions, navigation, objects, signals, world (the
 *           |  set the app already had), and flow, light, trust and
 *           |  housekeeping (drawn for the features that had none).
 *  How      |  GLYPHS merges the families. IconName is the union of
 *           |  their names, so a name that is not drawn does not
 *           |  compile. A name in two families is a mistake the
 *           |  merge throws on at load (and a test checks). The
 *           |  component, `Icon`, is in ui/Icon.tsx with the same
 *           |  API as before.
 *  Note     |  The mark is not an icon: it is the logo, and lives in
 *           |  @nvx/aperture (mark.tsx). Never redraw it here.
 * ------------------------------------------------------------------
 */

import { ACTIONS_GLYPHS } from './actions';
import { FLOW_GLYPHS } from './flow';
import { HOUSEKEEPING_GLYPHS } from './housekeeping';
import { LIGHT_GLYPHS } from './light';
import { NAVIGATION_GLYPHS } from './navigation';
import { OBJECTS_GLYPHS } from './objects';
import { SIGNALS_GLYPHS } from './signals';
import { TRUST_GLYPHS } from './trust';
import type { Glyph } from './types';
import { WORLD_GLYPHS } from './world';

export { cutOf, type Glyph, ICON_SIZES, type IconSize, STROKE_OF } from './types';

/** The families, in the order they are listed, each with its glyphs. */
export const FAMILIES = {
  actions: ACTIONS_GLYPHS,
  navigation: NAVIGATION_GLYPHS,
  objects: OBJECTS_GLYPHS,
  signals: SIGNALS_GLYPHS,
  world: WORLD_GLYPHS,
  flow: FLOW_GLYPHS,
  light: LIGHT_GLYPHS,
  trust: TRUST_GLYPHS,
  housekeeping: HOUSEKEEPING_GLYPHS,
} as const;

export type IconFamily = keyof typeof FAMILIES;

type Merged = typeof ACTIONS_GLYPHS &
  typeof NAVIGATION_GLYPHS &
  typeof OBJECTS_GLYPHS &
  typeof SIGNALS_GLYPHS &
  typeof WORLD_GLYPHS &
  typeof FLOW_GLYPHS &
  typeof LIGHT_GLYPHS &
  typeof TRUST_GLYPHS &
  typeof HOUSEKEEPING_GLYPHS;

export type IconName = keyof Merged;

function merge(): Record<IconName, Glyph> {
  const out: Record<string, Glyph> = {};
  for (const [family, glyphs] of Object.entries(FAMILIES) as [IconFamily, Record<string, Glyph>][])
    for (const [name, glyph] of Object.entries(glyphs)) {
      if (Object.hasOwn(out, name))
        throw new Error(`The icon "${name}" is drawn twice (again in ${family}).`);
      out[name] = glyph;
    }
  return out as Record<IconName, Glyph>;
}

/** Every glyph by name. */
export const GLYPHS: Readonly<Record<IconName, Glyph>> = merge();

/** The family a glyph belongs to. */
export const familyOf = (name: IconName): IconFamily =>
  (Object.keys(FAMILIES) as IconFamily[]).find((f) => Object.hasOwn(FAMILIES[f], name)) as IconFamily;

/** Every name, in family order. */
export const ICON_NAMES = Object.keys(GLYPHS) as IconName[];

/** Whether a stored name (a notebook's icon) is one this set can draw. */
export const isIconName = (v: unknown): v is IconName => typeof v === 'string' && Object.hasOwn(GLYPHS, v);
