/**
 * ------------------------------------------------------------------
 *  Title    |  View errors
 *  Ref      |  roadmap DI1, GU3 · docs/fragments/errors/di3b-views.md
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  The refusals a person can see from the view routes,
 *           |  each with a title, a hint and a code in docs/errors.md.
 *  How      |  Plain functions that return an AncileError; the route
 *           |  throws them. A model never sees these: the tool answers
 *           |  a model in the checker's own sentences.
 * ------------------------------------------------------------------
 */

import { AncileError } from '@nvx/contracts';

const cut = (s: string) => (s.length > 60 ? `${s.slice(0, 57)}...` : s);

export const surfaceViewUnknown = (id: string) =>
  new AncileError({
    code: 'surface.view_unknown',
    title: "That isn't something NVX Ancile can draw.",
    hint: `There is no view called "${cut(id)}". Ask for usage, runs or cache in Keystone (Ctrl K).`,
    status: 404,
    errorClass: 'permanent',
  });

export const surfaceViewParams = (id: string, problems: string[]) =>
  new AncileError({
    code: 'surface.view_params',
    title: "That view doesn't take those settings.",
    hint: `${id}: ${problems.slice(0, 3).join(' ')}`,
    status: 400,
    errorClass: 'permanent',
  });

export const surfaceViewSlow = (id: string, ms: number) =>
  new AncileError({
    code: 'surface.view_slow',
    title: 'That took too long to read.',
    hint: `${id} did not answer in ${Math.round(ms / 1000)} seconds. Try a shorter range, or try again in a moment.`,
    status: 504,
    errorClass: 'transient',
  });

export const surfaceViewFailed = (id: string) =>
  new AncileError({
    code: 'surface.view_failed',
    title: "That couldn't be read just now.",
    hint: `${id} failed to read its data. Try again; if it keeps failing, restart NVX Ancile.`,
    status: 502,
    errorClass: 'transient',
  });
