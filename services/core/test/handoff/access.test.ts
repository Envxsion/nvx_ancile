/**
 * ------------------------------------------------------------------
 *  Title    |  CC5: who may write, load and delete a handoff pack
 *  Ref      |  services/core/src/http/localAuth.ts (SESSION_WRITES)
 *  ID       |  core/test
 * ------------------------------------------------------------------
 *  Purpose  |  A pack holds words from a thread and loading one sends
 *           |  them to a model or engine, so writing, loading and
 *           |  deleting are the paired browser's alone; a script with
 *           |  the install key may only read.
 *  How      |  The real access classifier over each route's path.
 * ------------------------------------------------------------------
 */

import { describe, expect, it } from 'vitest';
import { accessFor } from '../../src/http/localAuth';

describe('handoff pack routes', () => {
  it('are the paired browser’s alone to change', () => {
    expect(accessFor('POST', '/threads/thr_1/handoff-packs')).toBe('session');
    expect(accessFor('POST', '/handoff-packs/hop_1/load')).toBe('session');
    expect(accessFor('DELETE', '/handoff-packs/hop_1')).toBe('session');
  });

  it('may be read with the install key, like the thread they come from', () => {
    expect(accessFor('GET', '/threads/thr_1/handoff-packs')).toBe('any');
    expect(accessFor('GET', '/handoff-packs/hop_1')).toBe('any');
  });
});
