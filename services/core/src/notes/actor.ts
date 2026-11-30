/**
 * ------------------------------------------------------------------
 *  Title    |  Who is writing a note right now
 *  Ref      |  NK1a (every change names who made it)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  The notes list and the editor call the notebook
 *           |  repository, which has no room for "and I am an agent".
 *           |  A caller that is not the person says so for the span of
 *           |  its work with withNoteActor(); the repository reads it
 *           |  back when it commits.
 *  How      |  An AsyncLocalStorage. Without it, a write made inside a
 *           |  run (the request context carries a run id) is the
 *           |  agent's, with that run; any other write is the
 *           |  person's.
 *  Note     |  The note verbs do not use this: they pass their actor
 *           |  (agent, run, model) straight to the notes module.
 * ------------------------------------------------------------------
 */

import { AsyncLocalStorage } from 'node:async_hooks';
import type { NoteActor } from '@nvx/contracts';
import { currentContext } from '../context';

const als = new AsyncLocalStorage<NoteActor>();
const automationWrite = new AsyncLocalStorage<true>();

/** Run `fn` with every note write inside it attributed to `actor`. */
export const withNoteActor = <T>(actor: NoteActor, fn: () => T): T => als.run(actor, fn);

/**
 * Run `fn` as an automation's own write to the notes (NK2b): the "a note changed" event it causes is dropped, so an
 * automation that adds to a note never starts itself.
 */
export const withAutomationWrites = <T>(fn: () => T): T => automationWrite.run(true, fn);
export const inAutomationWrite = (): boolean => automationWrite.getStore() === true;

/** The actor for a write made now, by whoever did not say. */
// TODO(phase-3): automations (automations/wiring.ts appendNote) should say withNoteActor(), so their notes name them.
export function actorNow(): NoteActor {
  const said = als.getStore();
  if (said) return said;
  const run = currentContext()?.runId;
  return run ? { kind: 'agent', name: null, run_id: run, model: null } : { kind: 'person' };
}
