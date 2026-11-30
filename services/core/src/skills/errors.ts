/**
 * ------------------------------------------------------------------
 *  Title    |  Skill errors
 *  Ref      |  M13a · docs/fragments/errors/m13a-skills.md
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Every way learned skills can refuse a request, with
 *           |  words that say what happened and what to do.
 *  How      |  Plain AncileErrors, one function each, so a route and a
 *           |  tool say the same thing. Codes are in the docs fragment.
 * ------------------------------------------------------------------
 */

import { AncileError } from '@nvx/contracts';

const refuse = (
  code: string,
  title: string,
  hint: string,
  status: number,
  context?: Record<string, unknown>,
) =>
  new AncileError({
    code,
    title,
    hint,
    status,
    errorClass: 'permanent',
    ...(context && { context }),
  });

export const skillNotFound = () =>
  refuse(
    'skills.not_found',
    'That skill is not there',
    'It may have been removed to make room. Open Memory › Skills to see what the notebook has.',
    404,
  );

export const runNotFound = () =>
  refuse(
    'skills.run_not_found',
    'That run is not there',
    'Open the thread it was in and mark the answer from there.',
    404,
  );

export const notProposed = (state: string) =>
  refuse(
    'skills.not_proposed',
    state === 'published' ? 'That skill is already published' : 'That skill was rejected',
    state === 'published'
      ? 'Agents can already use it. Edit it, or stop offering it.'
      : 'A rejected skill stays rejected. A new one is proposed when the same kind of work goes well twice more.',
    409,
  );

export const notEditable = () =>
  refuse(
    'skills.not_editable',
    'A rejected skill cannot be edited',
    'It stays as it is. A new one is proposed when the same kind of work goes well twice more.',
    409,
  );

export const badText = (why: string) =>
  refuse(
    'skills.bad_text',
    'That is not a skill',
    `${why}. A skill is numbered steps, a Tools line and bullet checks.`,
    400,
  );

export const readOnlyRun = () =>
  refuse(
    'skills.read_only_run',
    'This run can read skills, not change them',
    'Only work you started yourself (a turn you typed, or a Coding lab run) can suggest a change. A background run, an automation or a helper can only read.',
    403,
  );

export const patchNotPublished = () =>
  refuse(
    'skills.patch_not_published',
    'Only a published skill can be patched',
    'Review the skill first. Until it is published no agent reads it.',
    409,
  );

export const patchEdited = () =>
  refuse(
    'skills.patch_edited',
    'You edited this skill, so it is left alone',
    'An agent never changes a skill you edited. Change it yourself, or reject it and let a new one be proposed.',
    409,
  );

export const patchStale = () =>
  refuse(
    'skills.patch_stale',
    'The skill changed since it was read',
    'Read it again and send the change against the new revision.',
    409,
  );

export const patchNotFound = () =>
  refuse(
    'skills.patch_not_found',
    'That passage is not in the skill',
    'Copy the passage exactly as the skill reads, and try again.',
    409,
  );

export const patchAmbiguous = (n: number) =>
  refuse(
    'skills.patch_ambiguous',
    'That passage appears more than once',
    `It matches in ${n} places. Include enough around it that it matches in one place only.`,
    409,
    { matches: n },
  );

export const patchBreaks = (why: string) =>
  refuse(
    'skills.patch_breaks',
    'That change would leave something that is not a skill',
    `${why}. Keep the steps, the Tools line and the checks in their shape.`,
    409,
  );

export const patchNothing = () =>
  refuse(
    'skills.patch_nothing',
    'That change changes nothing',
    'The new passage reads the same as the old one.',
    400,
  );

export const patchWaiting = (n: number) =>
  refuse(
    'skills.patch_waiting',
    `${n} changes to this skill are already waiting for review`,
    'Your person looks at them in Memory › Skills. Wait for them before sending more.',
    409,
    { waiting: n },
  );

export const patchDecided = () =>
  refuse(
    'skills.patch_decided',
    'That change was already decided',
    'It was applied or rejected earlier. Open the skill to see how it reads now.',
    409,
  );

export const patchSeenOther = () =>
  refuse(
    'skills.patch_seen_other',
    'The skill changed while you were looking at it',
    'Open it again to see the change against the words as they are now.',
    409,
  );
