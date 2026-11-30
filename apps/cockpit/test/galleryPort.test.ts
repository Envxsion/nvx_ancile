/**
 * ------------------------------------------------------------------
 *  Title    |  The gallery's port
 *  Ref      |  LI1 · docs/testing.md (States gallery, Commands)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  ANCILE_GALLERY_PORT moves the gallery off :7911, and
 *           |  nothing moves it onto a stack: 7700, 7701, 7800, 7801
 *           |  and 7901 are refused, as is anything that is not a
 *           |  port. tests/gallery/run.mjs keeps a copy of the rule
 *           |  (it cannot import TypeScript), so this also reads the
 *           |  runner and checks the two lists agree.
 * ------------------------------------------------------------------
 */

import { describe, expect, it } from 'vitest';
import { GALLERY_DEFAULT_PORT, galleryPort, STACK_PORTS } from '../testbed/gallery/dims';
import { read } from './tokenCss';

describe('the gallery port', () => {
  it('is 7911 unless ANCILE_GALLERY_PORT says otherwise', () => {
    expect(galleryPort(undefined)).toBe(GALLERY_DEFAULT_PORT);
    expect(galleryPort('')).toBe(7911);
    expect(galleryPort('7912')).toBe(7912);
  });

  it('refuses every stack port', () => {
    for (const port of STACK_PORTS) expect(() => galleryPort(String(port))).toThrow(/stacks' ports/);
    expect([...STACK_PORTS]).toEqual([7700, 7701, 7800, 7801, 7901]);
  });

  it('refuses a value that is not a port', () => {
    for (const bad of ['abc', '80', '70000', '7911.5', '-1'])
      expect(() => galleryPort(bad)).toThrow(/not a port/);
  });

  it('is guarded the same way in the runner', () => {
    const runner = read('../../../tests/gallery/run.mjs');
    const listed = /const STACK_PORTS = \[([^\]]+)\]/.exec(runner)?.[1];
    expect(listed?.split(',').map((n) => Number(n.trim()))).toEqual([...STACK_PORTS]);
    expect(runner).toContain('ANCILE_GALLERY_PORT');
  });
});
