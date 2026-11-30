/**
 * ------------------------------------------------------------------
 *  Title    |  Memory service errors
 *  Ref      |  docs/errors.md (memory.*)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  The errors the memory service raises for a missing, gone
 *           |  or clashing entry or file, moved out of service.ts.
 *  How      |  Plain factories; the service throws what they return.
 * ------------------------------------------------------------------
 */

import { AncileError } from '@nvx/contracts';

export const entryGone = (path: string, key: string) =>
  new AncileError({
    code: 'memory.entry_not_found',
    title: 'That entry is no longer in this file',
    hint: 'It was changed or removed in the file. Reload it; what you typed is still in the box.',
    status: 404,
    errorClass: 'permanent',
    context: { path, key },
  });

export const fileGone = (path: string) =>
  new AncileError({
    code: 'memory.not_found',
    title: 'That memory file does not exist',
    hint: 'Open Memory to see the files there are, or create it.',
    status: 404,
    errorClass: 'permanent',
    detail: path,
  });

export const supersededEntry = () =>
  new AncileError({
    code: 'memory.superseded_entry',
    title: 'An earlier belief is kept as it was',
    hint: 'Remove it, or edit the entry that replaced it.',
    status: 409,
    errorClass: 'permanent',
  });

export const entryExists = (path: string) =>
  new AncileError({
    code: 'memory.entry_exists',
    title: 'That file already says this',
    hint: 'Remove this copy instead, or change the wording so the two differ.',
    status: 409,
    errorClass: 'permanent',
    context: { path },
  });
