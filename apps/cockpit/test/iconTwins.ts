/**
 * ------------------------------------------------------------------
 *  Title    |  Icon twins: the check that no glyph means two actions
 *  Ref      |  D13 ("No icon means two different actions") · test/iconTwins.test.ts
 *  ID       |  cockpit (tests only)
 * ------------------------------------------------------------------
 *  Purpose  |  Given the controls of each surface (an action's id, what
 *           |  it does and the glyph it wears), find the surfaces where
 *           |  two different actions wear the same glyph. The same
 *           |  sparkle once wore two meanings in the composer.
 *  How      |  A control is { surface, action, icon }. Two controls on
 *           |  one surface are twins when their icons are the same and
 *           |  their actions are not: the same action twice (a toggle,
 *           |  a row repeated per item) is one meaning and is fine.
 * ------------------------------------------------------------------
 */

export interface IconControl {
  /** Where the control is drawn: an object's menu, the composer, a toolbar. */
  surface: string;
  /** What it does: the action id, or the label for a control that has no id. Same action, same string. */
  action: string;
  icon: string;
}

/** The surfaces where one glyph is worn by more than one action, as "surface: icon (action, action)". */
export function twinFaults(controls: readonly IconControl[]): string[] {
  const bySurface = new Map<string, Map<string, Set<string>>>();
  for (const c of controls) {
    const icons = bySurface.get(c.surface) ?? new Map<string, Set<string>>();
    const actions = icons.get(c.icon) ?? new Set<string>();
    actions.add(c.action);
    icons.set(c.icon, actions);
    bySurface.set(c.surface, icons);
  }
  const out: string[] = [];
  for (const [surface, icons] of bySurface)
    for (const [icon, actions] of icons)
      if (actions.size > 1) out.push(`${surface}: ${icon} (${[...actions].sort().join(', ')})`);
  return out.sort();
}
