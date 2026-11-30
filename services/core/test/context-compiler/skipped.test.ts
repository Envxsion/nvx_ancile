/**
 * ------------------------------------------------------------------
 *  Title    |  Notes the memory service never offers, named in the receipt
 *  Ref      |  M11 · wiring/m11.ts (skippedNotes) · memory/states.ts
 *  ID       |  core/test
 * ------------------------------------------------------------------
 *  Purpose  |  A stale, refuted or replaced note is filtered out before
 *           |  packing, by the rule in memory/states.ts. The receipt
 *           |  names each one with the state it was in, by that same
 *           |  rule: a note that is merely disputed or unconfirmed is
 *           |  offered, so it is not named here.
 *  How      |  A real MemoryIndex over a real git memory repository
 *           |  with a file whose notes carry each state.
 * ------------------------------------------------------------------
 */

import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { MemoryIndex } from '../../src/memory/index';
import { GitMemoryProvider } from '../../src/memory/repo';
import { skippedNotes } from '../../src/wiring/m11';
import { MEMORY_TEMPLATE } from '../support/harness';

let dir: string | undefined;
afterAll(async () => dir && rm(dir, { recursive: true, force: true }));

describe('skippedNotes', () => {
  it('names the notes the memory service filters, by their state, and no others', async () => {
    dir = await mkdtemp(join(tmpdir(), 'ancile-skip-'));
    const provider = new GitMemoryProvider({
      root: join(dir, 'memory'),
      author: { name: 'NVX Ancile', email: 'memory@ancile.local' },
      template: MEMORY_TEMPLATE,
    });
    await provider.write({
      path: 'PROJECTS/pumps.md',
      content: [
        '---',
        'type: projects',
        'scope: notebook',
        'updated: 2026-11-22',
        '---',
        '# Pumps',
        '',
        '- Live note. <!-- m:h:live000001 st:confirmed sl:you -->',
        '- Unconfirmed note. <!-- m:h:sug0000001 st:suggested sl:inferred -->',
        '- Old note. <!-- m:h:old0000001 st:stale sl:observed -->',
        '- Wrong note. <!-- m:h:wrong00001 st:refuted sl:observed -->',
        '- Ended note. <!-- m:h:ended00001 st:confirmed sl:you vt:2020-01-01 -->',
        '',
        '## Superseded',
        '',
        '- ~~Replaced note.~~ <!-- m:h:gone000001 st:superseded sl:you -->',
        '',
      ].join('\n'),
      baseVersion: null,
      message: 'test',
      author: { name: 'You', email: 'you@ancile.local' },
    } as never);
    const index = new MemoryIndex(provider);
    await index.refresh('PROJECTS/pumps.md');

    const named = skippedNotes(
      index,
      () => new Date('2026-11-22T00:00:00Z'),
    )(['PROJECTS/pumps.md', 'USER.md']);
    const byKey = new Map(named.map((s) => [s.key, s.state]));
    expect(byKey.get('h:old0000001')).toBe('stale');
    expect(byKey.get('h:wrong00001')).toBe('refuted');
    // Its valid-to date passed, so it reads as stale today.
    expect(byKey.get('h:ended00001')).toBe('stale');
    // Never offered, whatever its own state says.
    expect(byKey.get('h:gone000001')).toBe('superseded');
    // Offered (with a note on it), so not named here.
    expect(byKey.has('h:live000001')).toBe(false);
    expect(byKey.has('h:sug0000001')).toBe(false);
  });
});
