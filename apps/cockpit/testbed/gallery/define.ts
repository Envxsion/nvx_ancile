/**
 * ------------------------------------------------------------------
 *  Title    |  defineStories
 *  Ref      |  LI1 (docs/testing.md, States gallery)
 *  ID       |  cockpit (dev server and gallery build only, never shipped)
 * ------------------------------------------------------------------
 *  Purpose  |  What a *.stories.tsx file calls: it checks the story is
 *           |  complete and hands the gallery a normalised copy.
 *  How      |  Every one of the ten standard states must be a state
 *           |  or na('reason of ten characters or more'). A story that
 *           |  is not complete throws when the gallery loads, naming
 *           |  the file, so a missing state cannot go unseen.
 * ------------------------------------------------------------------
 */

import type { z } from 'zod';
import { MIN_NA_REASON, STANDARD_STATES } from './dims';
import { GALLERY_SENTINEL } from './sentinel';
import type { NotApplicable, StateDef, StateEntry, Story, StoryDef } from './types';

/** The state does not apply to this component, and here is why. */
export const na = (reason: string): NotApplicable => ({ na: reason });

/** A call that never answers: how a story shows a request still on its way (loading). */
export const never = (): Promise<never> => new Promise<never>(() => undefined);

/** A fixture checked against the contract's own schema, so it cannot drift from what Core sends. */
export function fixture<T>(schema: z.ZodType<T>, value: unknown): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success)
    throw new Error(
      `A story fixture does not match its contract schema: ${parsed.error.issues
        .slice(0, 3)
        .map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`)
        .join('; ')}`,
    );
  return parsed.data;
}

const ID = /^[a-z0-9]+(-[a-z0-9]+)*(\.[a-z0-9]+(-[a-z0-9]+)*)+$/;

const normalise = (entry: StateEntry): StateDef | NotApplicable =>
  typeof entry === 'function' ? { render: entry } : entry;

export function defineStories(def: StoryDef): Story {
  if (!ID.test(def.id))
    throw new Error(`Story id "${def.id}" is not dir.kebab-name (for example thread.composer).`);
  const states: Story['states'] = {};
  for (const [name, entry] of Object.entries(def.states)) states[name] = normalise(entry);
  for (const name of STANDARD_STATES) {
    const s = states[name];
    if (!s)
      throw new Error(
        `Story ${def.id} is missing the standard state "${name}": give it a state or na('why').`,
      );
    if ('na' in s && s.na.trim().length < MIN_NA_REASON)
      throw new Error(
        `Story ${def.id}: na() for "${name}" needs a reason of at least ${MIN_NA_REASON} characters.`,
      );
  }
  if (def.contract && def.contract.gallery.story !== def.id)
    throw new Error(
      `Story ${def.id} carries the contract "${def.contract.id}", which says it is drawn by ${def.contract.gallery.story}.`,
    );
  // The sentinel rides along so a production bundle that holds a story is caught (scripts/no-gallery.mjs).
  Object.defineProperty(def, '__sentinel', { value: GALLERY_SENTINEL, enumerable: false });
  return { ...def, states, source: '' };
}
