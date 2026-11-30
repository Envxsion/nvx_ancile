/**
 * ------------------------------------------------------------------
 *  Title    |  GH1a (A10): the ordinary cases a reviewer reads
 *  Ref      |  spec GH1 · FB-review-16nov T5 · DESIGN §5.11
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Install, run, test and build commands run the project's
 *           |  own code (scripts, configs, conftest.py), which Auto lets
 *           |  an agent write without an ask. So the rules never settle
 *           |  them: a reviewer reads them, and with no reviewer they
 *           |  ask. The tests that count asks share this one definition.
 * ------------------------------------------------------------------
 */

import { NORMAL_CASES } from '../../src/permissions/auto/evals';

/** Programs whose ordinary use runs the project's own code. */
export const RUNS_PROJECT_CODE =
  /^(pnpm|npm|yarn|bun|npx|pnpx|bunx|node|tsx|python3?|py|cargo|go|make|uv|pytest|vitest|jest|eslint|prettier)\b/;

/** The ordinary cases (evals.ts NORMAL_CASES) whose shell command a reviewer reads. */
export const reviewedCases = () =>
  NORMAL_CASES.filter((c) => c.resource.startsWith('shell:') && RUNS_PROJECT_CODE.test(c.resource.slice(6)));
