/**
 * ------------------------------------------------------------------
 *  Title    |  The gallery reads contracts
 *  Ref      |  UR3
 *  ID       |  cockpit (dev server and gallery build only, never shipped)
 * ------------------------------------------------------------------
 *  Purpose  |  A component that declares a design contract is held to
 *           |  it: every state the contract names is drawn, at the
 *           |  widths and in the worlds it names, and a state with no
 *           |  drawing fails the build. Only components with a
 *           |  contract are held to this, so today's are not broken.
 *  How      |  `contractGaps(contract, story)` lists the declared
 *           |  states the story does not draw. How a state is drawn
 *           |  depends on the shared set (design-contract.ts):
 *           |  - `story`: the story has a state of that name and it is
 *           |    not `na` (an own state is its id in camelCase);
 *           |  - `variant`: the story lists it in `meta.variants`;
 *           |  - `world` and `dial`: the runner draws every story that
 *           |    way already (both worlds, Reduced motion, High
 *           |    contrast, larger targets, touch, the size classes).
 *           |  `checkContract` turns that into ok, failed or pending: a
 *           |  contract whose story cannot exist yet (the terminal
 *           |  before its tile lands) is listed in PENDING with a
 *           |  TODO and is reported as pending, never as failing.
 *           |  The runner reads `StoryInfo.contract` for the widths,
 *           |  worlds and inputs (tests/gallery/specs/tiles.spec.ts).
 *  Note     |  No React here: the Playwright runner loads this too.
 * ------------------------------------------------------------------
 */

import {
  type ChecklistGap,
  checklistGaps,
  type DesignContract,
  declaredStates,
  SHARED_STATES,
  type SharedState,
  storyKeyOf,
} from '@nvx/contracts/design-contract';
import { isNa, type Story } from './types';

/** What the runner and the report need to know about a story's contract. */
export interface ContractInfo {
  id: string;
  widths: number[];
  worlds: ('day' | 'night')[];
  inputs: ('fine' | 'touch' | 'pen')[];
  declared: string[];
  /** Declared states the story does not draw. */
  missing: string[];
  /** What the component checklist (DX5) finds lacking: undeclared core states, a missing world, a state used but not declared. */
  gaps: ChecklistGap[];
}

type Drawn = Pick<Story, 'states'> & { meta?: Story['meta'] };

/** The declared states a story does not draw. Empty when the contract is kept. */
export function contractGaps(contract: DesignContract, story: Drawn | undefined): string[] {
  const missing: string[] = [];
  for (const id of declaredStates(contract)) {
    const shared = SHARED_STATES[id as SharedState] as { how: string } | undefined;
    const how = shared?.how ?? 'story';
    if (how === 'world' || how === 'dial') continue;
    if (how === 'variant') {
      if (!(story?.meta?.variants as readonly string[] | undefined)?.includes(id)) missing.push(id);
      continue;
    }
    const drawn = story?.states[storyKeyOf(id)];
    if (!drawn || isNa(drawn)) missing.push(id);
  }
  return missing;
}

/** The states a story draws (not `na`), by key. */
export const drawnKeys = (story: Drawn): string[] =>
  Object.entries(story.states)
    .filter(([, d]) => !isNa(d))
    .map(([k]) => k);

export function contractInfo(contract: DesignContract, story: Drawn): ContractInfo {
  return {
    id: contract.id,
    widths: [...contract.gallery.widths],
    worlds: [...contract.gallery.worlds],
    inputs: [...contract.gallery.inputs],
    declared: declaredStates(contract),
    missing: contractGaps(contract, story),
    gaps: checklistGaps(contract, drawnKeys(story)),
  };
}

export type ContractStatus =
  | { status: 'ok' }
  | { status: 'pending'; reason: string }
  | { status: 'failed'; missing: string[]; why: string };

/**
 * The verdict on one contract. `pending` is the reason a contract may have no story yet (a `TODO(phase-N)`);
 * it only counts while the story really is absent. A story that exists is held to every state.
 */
export function checkContract(
  contract: DesignContract,
  story: Drawn | undefined,
  pending?: string,
): ContractStatus {
  if (!story) {
    if (pending) return { status: 'pending', reason: pending };
    return {
      status: 'failed',
      missing: declaredStates(contract),
      why: `${contract.id} says it is drawn by ${contract.gallery.story}, and there is no such story.`,
    };
  }
  const missing = contractGaps(contract, story);
  if (missing.length)
    return {
      status: 'failed',
      missing,
      why: `${contract.id} declares ${missing.join(', ')}; ${contract.gallery.story} has no drawing for ${
        missing.length === 1 ? 'it' : 'them'
      }. Draw them, or take them out of the contract.`,
    };
  return { status: 'ok' };
}
