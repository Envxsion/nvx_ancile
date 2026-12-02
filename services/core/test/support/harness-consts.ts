/**
 * ------------------------------------------------------------------
 *  Title    |  The fixed names the in-memory Core uses
 *  Ref      |  LF1 · moved out of harness.ts unchanged
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Hold the ids, tokens and folders every harness test
 *           |  shares, so the modules that build parts of the harness
 *           |  can read them without importing harness.ts.
 *  How      |  Plain constants. harness.ts re-exports the ones tests
 *           |  import from it.
 *  Note     |  PROMPTS_DIR and MEMORY_TEMPLATE are found from this
 *           |  file, so they stay right wherever the harness moves.
 * ------------------------------------------------------------------
 */

import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const WORKSPACE_ID = 'wsp_01TESTWORKSPACE000000000000';
export const USER_ID = 'usr_01TESTUSER00000000000000000';
export const TOKEN = 'x'.repeat(32);
export const GATEWAY = 'g'.repeat(32);

/** memory-template/ at the repository root. */
export const MEMORY_TEMPLATE = fileURLToPath(new URL('../../../../memory-template', import.meta.url));
/** The repository's own prompts, so fact-check tests run the real templates. */
export const PROMPTS_DIR = join(import.meta.dirname, '../../../../prompts');
