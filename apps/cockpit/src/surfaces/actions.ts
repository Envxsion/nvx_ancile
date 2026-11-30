/**
 * ------------------------------------------------------------------
 *  Title    |  What pressing an action card does
 *  Ref      |  roadmap DI1, GU1 · spec DI3 §8
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  An action card offers registry actions; pressing one is
 *           |  the person's own act. This holds the places that know
 *           |  how to do each, so the card never does anything by
 *           |  itself (no timer, no data update, no model).
 *  How      |  A feature registers a runner for a registry action id;
 *           |  runSurfaceAction(id) calls it from a real press and
 *           |  says whether anything ran. With no runner the card
 *           |  tells the person plainly and does nothing else.
 *  Note     |  TODO(phase-5): the palette's and menus' own performers
 *           |  are not reachable from here yet, so no registry action
 *           |  has a runner in this build; the card, its gate rules
 *           |  and the press are real and tested with a runner.
 * ------------------------------------------------------------------
 */

type Runner = () => void | Promise<void>;
const runners = new Map<string, Runner>();

export function registerSurfaceAction(id: string, run: Runner): () => void {
  runners.set(id, run);
  return () => {
    if (runners.get(id) === run) runners.delete(id);
  };
}

/** Run a registry action from a real press. False when nothing here knows how. */
export async function runSurfaceAction(id: string): Promise<boolean> {
  const run = runners.get(id);
  if (!run) return false;
  await run();
  return true;
}
