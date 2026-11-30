/**
 * ------------------------------------------------------------------
 *  Title    |  The receipt when Saver turns memory into an index (M11)
 *  Ref      |  TX1b · memory/index-pack.ts · context-compiler/memory.ts
 *  ID       |  core/test
 * ------------------------------------------------------------------
 *  Purpose  |  A pack over its threshold is sent as one line per note
 *           |  (the person's own notes stay whole). Nothing is cut by
 *           |  the compiler then; the receipt reads which lines the
 *           |  index listed, so a line in the request is a line in
 *           |  the receipt, and the form says `line`.
 * ------------------------------------------------------------------
 */

import type { ContextReceipt } from '@nvx/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { INDEX_HEADER } from '../../src/memory/index-pack';
import { type Harness, harness } from '../support/harness';

let h: Harness;
afterEach(async () => h?.close());

const note = (i: number) =>
  `Site ${i} contact is the duty engineer on extension ${4000 + i}, reachable from six in the morning until late evening.`;

describe('with Saver on', () => {
  it('keeps the notes the index listed as lines, and the ones it could not list as left out', async () => {
    h = await harness({ memory: true, toolResults: {}, saver: { mode: 'balanced' }, contextCompiler: true });
    const mem = h.memory as NonNullable<typeof h.memory>;
    const f = await mem.file('USER.md');
    const lines = Array.from(
      { length: 400 },
      (_, i) => `- ${note(i)} <!-- m:n${String(i).padStart(4, '0')} at:2026-10-01 -->`,
    );
    await mem.save('USER.md', {
      content: f.content.replace('## Preferences\n', `## Preferences\n${lines.join('\n')}\n`),
      base_sha: f.version,
    });
    const t = await h.newThread();
    const sent = await h.send(t, 'What is the contact for site 42?');
    await h.settle(sent.run_id);

    const req = h.provider.calls.at(-1)?.req;
    expect(req?.system).toContain(INDEX_HEADER);
    const r = (await h.call<ContextReceipt>('GET', `/messages/${sent.assistant_message_id}/context`)).body;

    const listed = r.items.filter((i) => i.part === 'memory' && i.form === 'line');
    expect(listed.length).toBeGreaterThan(20);
    expect(listed.every((i) => i.included && i.section === 'rules')).toBe(true);
    // Every listed note is a line of the request, and the receipt counts every line of the request (it lists
    // the first of them; the rest are in `not_listed`, never in doubt).
    for (const i of listed) expect(req?.system).toContain(`- ${i.id.slice(i.id.indexOf('#') + 1)}: `);
    const inRequest = [...(req?.system ?? '').matchAll(/^- (n\d{4}): /gm)].length;
    const houseRules = r.items.filter((i) => i.source === 'AGENTS.md' && i.included).length;
    expect(r.counts.included).toBe(inRequest + houseRules);
    expect(r.not_listed).toBeGreaterThan(0);
    // The ones the index had no room to list are named, not dropped without a word.
    const unlisted = r.items.filter((i) => i.part === 'memory' && !i.included && i.id.includes('#n'));
    expect(unlisted.length).toBeGreaterThan(0);
    expect(unlisted.every((i) => i.reason === 'budget')).toBe(true);
  });
});
