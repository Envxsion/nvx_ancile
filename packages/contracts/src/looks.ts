/**
 * ------------------------------------------------------------------
 *  Title    |  Looks (the themes a person can pick)
 *  Ref      |  ST1 §13 · DX3 · TT1
 *  ID       |  contracts
 * ------------------------------------------------------------------
 *  Purpose  |  The names of the themes, by world: the Day theme and the
 *           |  Night theme are each one of these. The preferences
 *           |  schema and the Settings row read this list, so a theme
 *           |  that is not here can never be saved.
 *  How      |  Eight themes ship, four by Day and four by Night. Lime
 *           |  plaster and Basalt live in the entry; the other six are
 *           |  lazy chunks (packages/aperture/src/looks/, loaded by
 *           |  aperture/looks.ts). To add one: its id here, its token
 *           |  file there, its texture in aperture/textures-more.ts.
 *           |  The schedule, the light cycle and the handover work for
 *           |  any pair of one Day and one Night theme.
 *  Note     |  The swatches Settings draws for each theme (four
 *           |  colours, so a theme that is not loaded can still be
 *           |  shown) are in the Cockpit's Settings folder
 *           |  (lookSwatches.ts), so the entry does not carry them.
 * ------------------------------------------------------------------
 */

export interface LookInfo {
  id: string;
  /** Which world the theme belongs to: the Day theme is always a day look. */
  world: 'day' | 'night';
  label: string;
}

export const LOOKS = [
  { id: 'lime', world: 'day', label: 'Lime plaster' },
  { id: 'ivory-silk', world: 'day', label: 'Ivory silk' },
  { id: 'sandstone', world: 'day', label: 'Sandstone' },
  { id: 'chalk-paper', world: 'day', label: 'Chalk paper' },
  { id: 'basalt', world: 'night', label: 'Basalt' },
  { id: 'obsidian', world: 'night', label: 'Obsidian' },
  { id: 'ember', world: 'night', label: 'Ember' },
  { id: 'maroon-silk', world: 'night', label: 'Maroon silk' },
] as const satisfies readonly LookInfo[];

export const DAY_LOOKS = ['lime', 'ivory-silk', 'sandstone', 'chalk-paper'] as const;
export const NIGHT_LOOKS = ['basalt', 'obsidian', 'ember', 'maroon-silk'] as const;

export type DayLook = (typeof DAY_LOOKS)[number];
export type NightLook = (typeof NIGHT_LOOKS)[number];

/** A Day theme and a Night theme that suit each other. Offered as presets; any pair still works. */
export interface LookPair {
  day: DayLook;
  night: NightLook;
}

export const LOOK_PAIRS = [
  { day: 'lime', night: 'basalt' },
  { day: 'ivory-silk', night: 'maroon-silk' },
  { day: 'sandstone', night: 'ember' },
  { day: 'chalk-paper', night: 'obsidian' },
] as const satisfies readonly LookPair[];

export const lookLabel = (id: string): string => LOOKS.find((l) => l.id === id)?.label ?? id;
