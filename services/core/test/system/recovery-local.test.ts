/**
 * DR1: recovery stays on this computer. Nothing that notices a crash, keeps what a crash cut off, tests a
 * backup or reports a damaged page may reach a network (so it can never send a crash report on its own), and
 * the Cockpit's error reports only write to the local log.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const read = (rel: string) =>
  readFileSync(fileURLToPath(new URL(`../../src/${rel}`, import.meta.url)), 'utf8');

const NETWORK =
  /\bfetch\s*\(|from ['"]node:(https?|net|tls|dgram)['"]|from ['"](undici|axios|got|node-fetch|ws)['"]|@nvx\/resilience|XMLHttpRequest|new WebSocket/;

describe('recovery is local only', () => {
  for (const file of [
    'conductor/partial.ts',
    'system/recovery.ts',
    'system/saveHealth.ts',
    'db/damage.ts',
    'db/durability.ts',
    'db/restoreTest.ts',
  ]) {
    it(`${file} reaches no network`, () => {
      expect(NETWORK.test(read(file))).toBe(false);
    });
  }

  it('the Cockpit error report is written to the local log and says nothing is sent', () => {
    const src = read('diagnostics/client-errors.ts');
    expect(src).toMatch(/nothing is sent anywhere/);
    expect(NETWORK.test(src)).toBe(false);
  });
});
