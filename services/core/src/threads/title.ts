/**
 * ------------------------------------------------------------------
 *  Title    |  Thread titles written by a model
 *  Ref      |  SK1 · prompts/threads/title.md
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  A new thread is named from the first words of its
 *           |  first message, with no model call. When the person has
 *           |  given the Thread titles job a tier or a model
 *           |  (Settings › Models › Background jobs), that model
 *           |  writes a short title instead.
 *  How      |  The afterSend hook of a turn. It acts only for the first
 *           |  message of a thread named automatically, only while
 *           |  "Name new threads" is on and the job is not Automatic.
 *           |  The model's title replaces the first-words title only
 *           |  if the thread is still named automatically when it
 *           |  arrives, so a name the person typed is never replaced.
 *  Note     |  Any failure leaves the first-words title. The call goes
 *           |  through the gateway as a 'title' purpose, so Usage
 *           |  counts it. TODO(phase-5): name a thread again after its
 *           |  first reply, when the prompt can use it.
 * ------------------------------------------------------------------
 */

import { z } from 'zod';
import { ALWAYS_ON, type JobSwitches } from '../automations/settings';
import type { JobModels } from '../jobs/store';
import { logFor } from '../obs/logger';
import { noteSkippedForPrivacy } from '../privacy/helper-scope';
import { type ThreadRecord, type ThreadRepo, textOf } from './repo';
import { readJson, runUtility, type UtilityDeps } from './utility';

const log = logFor('threads.title');

const Title = z.object({ title: z.string().min(1).max(120) });

const FALLBACK =
  'First message:\n{{first_user_message}}\n\nFirst reply (excerpt):\n{{first_assistant_reply}}\n\nWrite a title of 2 to 6 words in sentence case. Return JSON: {"title": "..."}';

/** The title as it should be kept: one line, no quotes, no trailing full stop, 60 characters at most. */
export function cleanTitle(raw: string): string | null {
  const t = raw
    .replace(/\s+/g, ' ')
    .replace(/^["'“”‘’\s]+|["'“”‘’\s]+$/g, '')
    .replace(/[.!?,:;]+$/, '')
    .trim();
  if (!t) return null;
  return t.length > 60 ? `${t.slice(0, 57).trimEnd()}…` : t;
}

export function threadNamer(
  deps: UtilityDeps & { repo: ThreadRepo; jobs: Pick<JobModels, 'choice'>; switches?: JobSwitches },
) {
  const switches = deps.switches ?? ALWAYS_ON;
  return async (thread: ThreadRecord, userMessageId: string): Promise<void> => {
    if (deps.jobs.choice('titles').kind === 'auto') return;
    if (!switches.on('auto_title')) return;
    // A new thread, named automatically, on its first message.
    if (thread.title_source !== 'auto' || thread.title !== 'New thread') return;
    const first = (await deps.repo.messages(thread.id)).find((m) => m.id === userMessageId);
    if (!first) return;
    const res = await runUtility(deps, {
      promptId: 'threads.title',
      fallback: FALLBACK,
      vars: {
        first_user_message: textOf(first.parts).slice(0, 2_000),
        first_assistant_reply: '(not written yet)',
      },
      maxOutputTokens: 60,
      taskClass: 'utility.title',
      scope: { threadId: thread.id, notebookId: thread.notebook_id ?? null },
    }).catch((err: unknown) => {
      // A private notebook with no model on this computer: the first words stay, and the log says why.
      if (!noteSkippedForPrivacy(log, 'title', thread.id, err))
        log.info({ err, thread_id: thread.id }, 'could not write a title; the first words stay');
      return null;
    });
    const title = res ? cleanTitle(readJson(res.text, Title)?.title ?? '') : null;
    if (!title) return;
    // The person may have renamed it while the model was writing.
    const now = await deps.repo.getThread(thread.id);
    if (now?.title_source !== 'auto') return;
    await deps.repo.patchThread(thread.id, { title });
  };
}
