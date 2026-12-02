/**
 * ------------------------------------------------------------------
 *  Title    |  Lessons read by the retrieval planner's choice (RX1)
 *  Ref      |  memory/picked.ts · memory/service.ts (`pack`)
 *  ID       |  core/test
 * ------------------------------------------------------------------
 *  Purpose  |  The lessons and standards read for a question used to
 *           |  be chosen by words in common with it. With the
 *           |  planner's pick (by meaning when a local model is
 *           |  ready) the notes it names are read, in its order, and
 *           |  only those: an empty pick reads none. A note that was
 *           |  taken back or does not exist is never offered because
 *           |  it was named. With no pick, the words choose, as before.
 *  How      |  The real memory service in the harness, asked for its
 *           |  ranked part, as the conductor does.
 * ------------------------------------------------------------------
 */

import type { MemoryFileContent } from '@nvx/contracts';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { retrievedPasses, retrievedScore } from '../../src/memory/picked';
import { type Harness, harness } from '../support/harness';

vi.setConfig({ testTimeout: 15_000 });

let h: Harness;
beforeAll(async () => {
  h = await harness({ memory: true });
}, 60_000);
afterAll(async () => {
  await h.close();
});

const PATH = 'FAILURES/pumps.md';
const NOTES = [
  '**Seal torque is quoted in newton metres.** Symptom: a report gave the torque without a unit. Cause: the unit was left out. Fix: always quote newton metres. Recognise: torque without a unit.',
  '**Priming comes before first use.** Symptom: the pump ran dry. Cause: the housing was empty. Fix: fill the housing and close the valve. Recognise: the pump ran dry.',
];

async function keys(): Promise<string[]> {
  const r = await h.call('PUT', `/memory/files/${PATH}`, {
    content: `# Pumps\n\n## Lessons\n\n${NOTES.map((n) => `- ${n}`).join('\n')}\n`,
    base_sha: null,
  });
  expect(r.status).toBe(200);
  const read = await h.call<MemoryFileContent>('GET', `/memory/files/${PATH}`);
  return read.body.entries.map((e) => e.key);
}

const ask = (query: string, picked?: ReadonlyMap<string, number>) =>
  h.memory?.pack({
    notebookId: null,
    modelId: 'm',
    contextWindow: 100_000,
    query,
    part: 'ranked',
    ...(picked && { picked }),
  });

describe('what the planner picked is what is read for the question', () => {
  it('reads the picked note when none of its words are in the question, and not the other', async () => {
    const [torque, priming] = await keys();
    expect(torque && priming).toBeTruthy();
    // By words alone, this question reads nothing.
    expect((await ask('how should dry running be avoided'))?.text).toBe('');
    // Picked by meaning, it is read, and only it.
    const got = await ask('how should dry running be avoided', new Map([[`${PATH}#${priming}`, 0.71]]));
    expect(got?.text).toContain('Priming comes before first use');
    expect(got?.text).not.toContain('Seal torque');
  });

  it('an empty pick reads none, even for a question that shares words with a note', async () => {
    await keys();
    expect((await ask('seal torque in newton metres'))?.text).toContain('Seal torque');
    expect((await ask('seal torque in newton metres', new Map()))?.text).toBe('');
  });

  it('a name that is no note here is ignored, and the two picked are read best first', async () => {
    const [torque, priming] = await keys();
    const got = await ask(
      'anything',
      new Map([
        [`${PATH}#no-such-key`, 0.99],
        [`${PATH}#${torque}`, 0.4],
        [`${PATH}#${priming}`, 0.8],
      ]),
    );
    const text = got?.text ?? '';
    expect(text.indexOf('Priming comes before first use')).toBeGreaterThan(-1);
    expect(text.indexOf('Priming comes before first use')).toBeLessThan(text.indexOf('Seal torque'));
    expect(text).not.toContain('no-such-key');
  });
});

describe('how a note is scored', () => {
  it('by words without a pick, with the old bar; by the pick with one, which has passed its own', () => {
    const noPick = { query: 'seal torque units' };
    expect(retrievedScore(noPick, 'a.md', 'k', 'the seal torque unit is newton metres')).toBeGreaterThan(0.2);
    expect(retrievedPasses(noPick, 0.19)).toBe(false);
    expect(retrievedPasses(noPick, 0.2)).toBe(true);
    const picked = { query: 'q', picked: new Map([['a.md#k', 0.05]]) };
    expect(retrievedScore(picked, 'a.md', 'k', 'text')).toBe(0.05);
    expect(retrievedScore(picked, 'a.md', 'other', 'text')).toBe(-1);
    expect(retrievedPasses(picked, 0.05)).toBe(true);
    expect(retrievedPasses(picked, -1)).toBe(false);
  });
});
