/**
 * ------------------------------------------------------------------
 *  Title    |  Keystone: the plain errors an answer in the bar can end in
 *  Ref      |  K4a · docs/errors.md (Keystone)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  The four errors the bar says in words: a private notebook
 *           |  with no model on this computer, a chip with nothing
 *           |  behind it, a chip whose target is gone, and no model able
 *           |  to answer. Each is an AncileError with a title and a hint.
 *  How      |  Split out of answer.ts so that file stays readable; the
 *           |  codes are unchanged and documented in docs/errors.md.
 * ------------------------------------------------------------------
 */

import { AncileError } from '@nvx/contracts';

export const needsLocal = (): AncileError =>
  new AncileError({
    code: 'keystone.needs_local_model',
    title: 'This notebook is private, so the answer needs a model on this computer',
    hint: 'Nothing was searched or sent. Pull a model with Ollama or turn on a compute node you run, then ask again.',
    status: 409,
    errorClass: 'permanent',
  });

export const readTargetMissing = (what: 'notebook' | 'thread' | 'note'): AncileError =>
  new AncileError({
    code: 'keystone.read_target_missing',
    title: `There is no ${what} to read`,
    hint: `Open a ${what} first, or turn the chip off and ask again.`,
    status: 422,
    errorClass: 'permanent',
  });

export const readTargetGone = (what: 'notebook' | 'thread' | 'note'): AncileError =>
  new AncileError({
    code: 'keystone.read_target_gone',
    title: `That ${what} is not there any more`,
    hint: 'It may have been deleted. Turn the chip off, or open another one, and ask again.',
    status: 404,
    errorClass: 'permanent',
  });

export const noAnswer = (cause?: unknown): AncileError =>
  new AncileError({
    code: 'keystone.no_answer',
    title: 'No model could answer that',
    hint: 'Check Settings › Health, or press "Open as a thread" to ask a larger model with a thread of its own.',
    status: 502,
    errorClass: 'transient',
    retryable: true,
    cause,
  });
