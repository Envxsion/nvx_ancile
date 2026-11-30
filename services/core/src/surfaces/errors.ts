/**
 * ------------------------------------------------------------------
 *  Title    |  Surface errors
 *  Ref      |  roadmap DI1, GU1 · docs/fragments/errors/di3a-surfaces.md
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  The refusals a person can see from the surface routes,
 *           |  each with a title, a hint and a code in docs/errors.md.
 *  How      |  Plain functions that return an AncileError; the route
 *           |  throws them. A model never sees these: the tool answers
 *           |  a model in the checker's own sentences.
 * ------------------------------------------------------------------
 */

import { AncileError } from '@nvx/contracts';

export const surfaceNotFound = () =>
  new AncileError({
    code: 'surface.not_found',
    title: "That question isn't there.",
    hint: 'It may have been deleted with its thread. Ask for it again.',
    status: 404,
    errorClass: 'permanent',
  });

export const surfaceAlreadyAnswered = () =>
  new AncileError({
    code: 'surface.already_answered',
    title: 'That question has already been answered.',
    hint: 'Only the first answer counts. If the run went on with a default, ask again in the thread.',
    status: 409,
    errorClass: 'permanent',
  });

export const surfaceBehindGate = () =>
  new AncileError({
    code: 'surface.behind_gate',
    title: 'A permission question comes first.',
    hint: 'Answer the permission prompt in this thread, then answer this question.',
    status: 409,
    errorClass: 'transient',
  });

export const surfaceBadPress = () =>
  new AncileError({
    code: 'surface.bad_press',
    title: "That card can't do that.",
    hint: 'Press one of the actions the card shows. A card that was not made by a model, or one that is not an action card, has nothing to press.',
    status: 400,
    errorClass: 'permanent',
  });

export const surfaceBadCatalog = () =>
  new AncileError({
    code: 'surface.bad_catalog',
    title: "That isn't a catalogue NVX Ancile can write a surface for.",
    hint: 'Ask for catalog=basic (A2UI basic catalogue, readable by any A2UI client) or leave it out for our own.',
    status: 400,
    errorClass: 'permanent',
  });

export const surfaceBadAnswer = (problems: string[]) =>
  new AncileError({
    code: 'surface.bad_answer',
    title: "That answer doesn't fit the question.",
    hint: problems.slice(0, 5).join(' '),
    status: 400,
    errorClass: 'permanent',
  });
