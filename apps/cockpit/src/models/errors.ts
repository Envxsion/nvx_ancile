/**
 * ------------------------------------------------------------------
 *  Title    |  Words for a failed models call
 *  Ref      |  DESIGN.md §16.7
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  One title and one hint for a failed call on the models
 *           |  screens: Core's own when it answered, else a plain
 *           |  "didn't reach Core".
 *  How      |  errorText(error, what) is pure.
 * ------------------------------------------------------------------
 */

import { ApiCallError } from '../lib/api';

export function errorText(e: unknown, what: string): { title: string; body?: string } {
  if (e instanceof ApiCallError) return { title: e.body.error.title, body: e.body.error.hint };
  return { title: `${what} didn't reach Core`, body: 'Check that NVX Ancile is running, then try again.' };
}
