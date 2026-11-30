/**
 * ------------------------------------------------------------------
 *  Title    |  Reach: the errors a person can see
 *  Ref      |  RP2b · docs/fragments/errors/rp2b-reach.md
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  One place for every `reach.*` error, each with a title
 *           |  that says what happened and a hint that says what to
 *           |  do. None of them names a path (paths stay on this
 *           |  computer and out of logs).
 * ------------------------------------------------------------------
 */

import { AncileError } from '@nvx/contracts';
import type { Refusal } from './safety';

const make = (code: string, title: string, hint: string, status: number, context?: Record<string, unknown>) =>
  new AncileError({ code, title, hint, status, errorClass: 'permanent', ...(context && { context }) });

const NEVER: Record<Refusal, string> = {
  root: 'A whole drive is too much to link. Choose the folder of one project.',
  home: 'Your home folder holds everything you have. Choose the folder of one project inside it.',
  system: 'Folders that belong to the system are never linked. Choose a folder of your own.',
  credentials: 'This folder holds keys or sign-ins, so it is never linked. Choose a project folder.',
  own_data: 'This is where NVX Ancile keeps its own data, so it is never linked.',
  downloads: 'Nothing works inside Downloads. Bring the file you need into the notebook instead.',
  excluded: 'You took this folder out of NVX Ancile’s reach, so it is never linked.',
};

export const reachErrors = {
  neverLinked: (why: Refusal) =>
    make('reach.never_linked', 'That folder cannot be linked', NEVER[why], 422, { why }),
  notYoursToWiden: () =>
    make(
      'reach.not_yours_to_widen',
      'Only you can give a notebook more folders',
      'A web page, a file or a tool cannot add one, and a thread that has read outside text cannot offer one. Choose the folder yourself from the notebook’s folders.',
      403,
    ),
  notYours: () =>
    make(
      'reach.not_yours',
      'That is not one of your folders yet',
      'NVX Ancile only offers folders you already use. Choose this one yourself from the notebook’s folders to link it.',
      409,
    ),
  outsideScope: () =>
    make(
      'reach.outside_scope',
      'This notebook’s limits do not allow that folder',
      'Allow the folder in the notebook’s limits first, then link it.',
      403,
    ),
  notAFolder: () =>
    make('reach.not_a_folder', 'That is not a folder', 'Choose a folder that exists on this computer.', 400),
  privateIntoOpen: () =>
    make(
      'reach.private_into_open',
      'A private notebook’s folder stays in that notebook',
      'Link a different folder, or make this notebook private too.',
      403,
    ),
  alreadyReachable: () =>
    make('reach.already_reachable', 'The notebook already reaches that folder', 'Nothing to link.', 409),
  offerGone: () =>
    make(
      'reach.offer_gone',
      'That offer is no longer there',
      'Link the folder again from the notebook’s folders.',
      404,
    ),
  downloadNone: () =>
    make(
      'reach.download_none',
      'That file is not in Downloads',
      'Check the name, or drop the file into the notebook.',
      404,
    ),
  downloadRefused: (why: string) =>
    make('reach.download_refused', 'That file cannot be brought in', why, 422),
  downloadsNotAgreed: () =>
    make(
      'reach.downloads_not_agreed',
      'Downloads has not been opened',
      'Say yes to looking in Downloads first.',
      403,
    ),
  /** The one-tap fix: a tool could not reach a folder (the title is the sentence the person reads). */
  notLinked: (title: string, hint: string, context: Record<string, unknown>) =>
    make('reach.not_linked', title, hint, 403, context),
};
