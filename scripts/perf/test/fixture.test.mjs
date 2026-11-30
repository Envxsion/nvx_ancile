/**
 * ------------------------------------------------------------------
 *  Title    |  Waiting for the services to go quiet
 *  Ref      |  EF1 §2 · docs/testing.md (Efficiency budgets)
 *  ID       |  scripts/perf
 * ------------------------------------------------------------------
 *  Purpose  |  The rest window must not start while a job that
 *           |  followed the fixture is still working: a background
 *           |  job is work, not rest. waitQuiet waits for it, and for
 *           |  the database to go quiet, and gives up in the end.
 *  How      |  A stand-in for the statement counter and for Core's
 *           |  API, so no stack is started.
 * ------------------------------------------------------------------
 */

import { describe, expect, it } from 'vitest';
import { backgroundWorkLeft, waitQuiet } from '../fixture.mjs';

/** A statement counter that sees `perWindow` statements in each window and no active runs or sources. */
const counter = (perWindow = 0) => ({
  sql: async () => [{ n: 0 }],
  reset: async () => {},
  read: async () => ({ statements: perWindow }),
});

const embeddings = (state) => ({ get: async () => ({ json: { context: { state } } }) });

describe('the passage-context job', () => {
  it('is work while passages are still owed a line, and not once nothing will run', async () => {
    expect(await backgroundWorkLeft(embeddings('working'))).toBe(true);
    expect(await backgroundWorkLeft(embeddings('waiting'))).toBe(true);
    for (const state of ['done', 'off', 'limit', 'no_model'])
      expect(await backgroundWorkLeft(embeddings(state))).toBe(false);
  });

  it('is not waited for when Core cannot say', async () => {
    expect(
      await backgroundWorkLeft({
        get: async () => {
          throw new Error('down');
        },
      }),
    ).toBe(false);
  });
});

describe('waitQuiet', () => {
  const fast = { windowMs: 5, timeoutMs: 2000 };

  it('resolves true once the database is quiet and nothing is left to do', async () => {
    expect(await waitQuiet(counter(0), fast)).toBe(true);
  });

  it('waits for a background job to finish before it calls the services quiet', async () => {
    let asked = 0;
    const also = async () => ++asked <= 4;
    expect(await waitQuiet(counter(0), { ...fast, also })).toBe(true);
    expect(asked).toBeGreaterThan(4);
  });

  it('gives up with false when a job never finishes, so the report can say so', async () => {
    expect(await waitQuiet(counter(0), { windowMs: 5, timeoutMs: 120, also: async () => true })).toBe(false);
  });

  it('does not call a busy database quiet', async () => {
    // 1,000 statements in a 5 ms window is far past a few a second.
    expect(await waitQuiet(counter(1000), { windowMs: 5, timeoutMs: 120 })).toBe(false);
  });
});
