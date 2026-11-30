/**
 * ------------------------------------------------------------------
 *  Title    |  The rows a thread chip adds to its menus
 *  Ref      |  CX1 §3 (spec CX1) · CX1b
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The effort, thinking, model and scope chips each have
 *           |  their own choices. This adds what they all share: the
 *           |  scope in words, Make default and Open in Settings at
 *           |  the foot of the popover, and the right-click menu
 *           |  (Why this value, Reset to default, Set for this
 *           |  notebook, Open in Settings).
 *  How      |  `useChipMenus('effort', { ... })` gives the foot rows
 *           |  and the right-click rows for that chip. Make default
 *           |  writes the chip's value to its row in Models ›
 *           |  Defaults, through the same binding Settings uses
 *           |  (chips/makeDefault.ts, loaded when it is chosen). A
 *           |  privacy or safety chip is read-only without the
 *           |  window's session: its rows say so and write nothing.
 *  Note     |  Reset to default is the thread's own: it clears the
 *           |  thread's choice so it follows the default again. In
 *           |  the composer's first download, so it reads the chip's
 *           |  facts from contracts/chips.ts, never the registry.
 * ------------------------------------------------------------------
 */

import { type ChipId, chipById } from '@nvx/contracts/chips';
import type { SettingGroupId } from '@nvx/contracts/settings-registry';
import { useNavigate } from '@tanstack/react-router';
import { settingsAt } from '../lib/settingsAt';
import type { MenuEntry } from '../ui/Menu';
import { type ChipFacts, contextItems, footItems, rights } from './chipModel';
import { useWindowSession } from './session';

export interface ChipMenuInput {
  /** The thread's own choice, as the row stores it; undefined or null: it follows the default. */
  value: unknown;
  /** The value on show in words, whether it is the thread's own or the default it follows. */
  valueWords: string;
  /** The default in words ("Medium", "Off"). */
  defaultWords: string;
  /** Put the thread back on the default. Absent: it has no reset here. */
  reset?: () => void;
  /** Keep this notebook's own value (Pro); absent: it is off, with `notebookReason`. */
  setForNotebook?: () => void;
  notebookReason?: string;
  /** The chip's value is the default itself (the model chip), so there is nothing to make default. */
  noMakeDefault?: boolean;
}

export interface ChipMenus {
  /** Rows to append to the popover. */
  foot: MenuEntry[];
  /** The right-click menu. */
  context: MenuEntry[];
}

export function useChipMenus(id: ChipId, input: ChipMenuInput): ChipMenus {
  const def = chipById(id);
  const target = def.makeDefault;
  const navigate = useNavigate();
  const fromWindow = useWindowSession();
  const own = input.value !== undefined && input.value !== null;
  const facts: ChipFacts = {
    entry: def.setting,
    scope: def.scope,
    valueWords: input.valueWords,
    chip: def,
    differs: own && !!target && input.valueWords !== input.defaultWords,
    rights: rights(def.setting, fromWindow),
  };
  const home = target ?? def.setting;
  const openSettings = () => void navigate(settingsAt(home.group as SettingGroupId, home.address));
  return {
    foot: footItems(facts, {
      ...(target &&
        own &&
        !input.noMakeDefault && {
          makeDefault: () => void import('./makeDefault').then((m) => m.makeDefault(target.id, input.value)),
        }),
      openSettings,
    }),
    context: contextItems(
      { ...facts, changed: own, defaultWords: input.defaultWords },
      {
        reset: input.reset,
        openSettings,
        setForNotebook: input.setForNotebook,
        notebookReason: input.notebookReason,
      },
    ),
  };
}
