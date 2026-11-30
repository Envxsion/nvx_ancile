/**
 * ------------------------------------------------------------------
 *  Title    |  Errors of the schedule and memory surfaces
 *  Ref      |  roadmap DI1, GU1 · docs/fragments/errors/di3f-lasting.md
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  The refusals a person can see when they press Create,
 *           |  Try it once, Keep, Not now or Undo on one of these
 *           |  cards, each with a title, a hint and a code in
 *           |  docs/errors.md.
 *  How      |  Plain functions that return an AncileError. A model
 *           |  never sees these (the tool answers it in the checker's
 *           |  sentences).
 * ------------------------------------------------------------------
 */

import { AncileError } from '@nvx/contracts';

export const lastingWrongKind = (want: string) =>
  new AncileError({
    code: 'surface.wrong_kind',
    title: "That card can't do that.",
    hint: `Only a ${want} card has this button. Reload the thread if the card looks different.`,
    status: 400,
    errorClass: 'permanent',
  });

export const lastingBadEdit = (problems: string[]) =>
  new AncileError({
    code: 'surface.bad_edit',
    title: "That change doesn't fit.",
    hint: problems.slice(0, 4).join(' '),
    status: 400,
    errorClass: 'permanent',
  });

export const lastingAlreadyMade = () =>
  new AncileError({
    code: 'surface.already_made',
    title: 'That has already been done.',
    hint: 'Reload the card to see where it stands. Undo takes it back.',
    status: 409,
    errorClass: 'permanent',
  });

export const lastingNothingToUndo = () =>
  new AncileError({
    code: 'surface.nothing_to_undo',
    title: 'There is nothing to take back here.',
    hint: 'The card has not made anything yet, or it was already taken back.',
    status: 409,
    errorClass: 'permanent',
  });

export const lastingRefused = (reason?: string) =>
  new AncileError({
    code: 'surface.refused',
    title: "NVX Ancile's permissions don't allow that here.",
    hint: reason ?? 'Change what this notebook or preset allows in Settings, Permissions, then press again.',
    status: 403,
    errorClass: 'permanent',
  });

export const lastingNotReady = (what: string) =>
  new AncileError({
    code: 'surface.not_ready',
    title: `${what} is not running yet.`,
    hint: 'NVX Ancile is still starting, or it is in safe mode. Try again in a moment.',
    status: 503,
    errorClass: 'transient',
  });
