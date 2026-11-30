/**
 * QF15f: a flow step that starts as the plain chat does (a) never sees a note written for another model,
 * and (b) does not get the pinned memory twice, once in the frozen system prompt and once in its own block.
 */
import { FULL_CONTEXT } from '@nvx/contracts';
import { describe, expect, it } from 'vitest';
import { flowThreadStart } from '../../src/conductor/turnHooks';
import { assemble } from '../../src/flows/context';
import { forStepModel, withoutCarried } from '../../src/flows/stepMemory';

const HEADER = 'Memory: notes the user has asked you to remember.';
const PINNED = [
  HEADER,
  '',
  '## Project (PROJECTS/kitchen.md)',
  '- Budget is 20,000 pounds',
  '',
  '## Quirks (MODELS/anthropic__claude-x.md)',
  '- Claude X ignores the word never',
  '',
  '## Quirks (MODELS/openai__gpt-y.md)',
  '- GPT Y adds a summary nobody asked for',
].join('\n');
const SYSTEM = `You are Ancile.\n\n${PINNED}`;

describe('a note written for another model', () => {
  it('is taken out of the frozen prompt for a step run by a different model', () => {
    const out = forStepModel(SYSTEM, 'openai/gpt-y');
    expect(out).toContain('GPT Y adds a summary');
    expect(out).not.toContain('Claude X ignores');
    expect(out).toContain('Budget is 20,000 pounds');
  });
  it('is all taken out for a step with no model of its own', () => {
    const out = forStepModel(SYSTEM, null);
    expect(out).not.toContain('Claude X');
    expect(out).not.toContain('GPT Y');
    expect(out).toContain('Budget is 20,000');
  });
  it('leaves a prompt with no model notes exactly as it was', () => {
    const plain = `You are Ancile.\n\n${HEADER}\n\n## Project (PROJECTS/k.md)\n- A fact`;
    expect(forStepModel(plain, 'x/y')).toBe(plain);
  });
});

describe('flowThreadStart passes the step model through', () => {
  it('returns the epoch prompt without the other model notes', async () => {
    const msgs = [
      {
        id: 'm1',
        thread_id: 't',
        parent_id: null,
        role: 'user',
        parts: [{ type: 'text', text: 'hi' }],
        status: 'complete',
        created_at: '2026-11-16T00:00:00Z',
      },
      {
        id: 'm2',
        thread_id: 't',
        parent_id: 'm1',
        role: 'assistant',
        parts: [{ type: 'text', text: 'hello' }],
        status: 'complete',
        created_at: '2026-11-16T00:00:01Z',
      },
      {
        id: 'm3',
        thread_id: 't',
        parent_id: 'm2',
        role: 'user',
        parts: [{ type: 'text', text: 'again' }],
        status: 'complete',
        created_at: '2026-11-16T00:00:02Z',
      },
    ];
    const repo = { sentForms: async () => new Map([['m2', { epoch_id: 'ep1' }]]) };
    const epochs = { get: async () => ({ id: 'ep1', system_text: SYSTEM }) };
    const r = await flowThreadStart(
      repo as never,
      epochs as never,
      msgs as never,
      { input: { userMessageId: 'm3', threadId: 't' } },
      { id: 'openai/gpt-y' },
    );
    expect(r?.system).not.toContain('Claude X ignores');
    expect(r?.system).toContain('GPT Y adds');
  });
});

describe('pinned memory once', () => {
  it('drops from the step block what the frozen prompt already carries', () => {
    const block = [
      HEADER,
      '',
      '## Project (PROJECTS/kitchen.md)',
      '- Budget is 20,000 pounds',
      '- Tiles are ordered',
      '',
      '## Notes (THREADS/t.md)',
      '- Ranked fact for this question',
    ].join('\n');
    const out = withoutCarried(block, SYSTEM);
    expect(out).not.toContain('Budget is 20,000');
    expect(out).toContain('Tiles are ordered');
    expect(out).toContain('Ranked fact for this question');
  });
  it('is empty when everything is carried', () => {
    expect(
      withoutCarried(`${HEADER}\n\n## Project (PROJECTS/kitchen.md)\n- Budget is 20,000 pounds`, SYSTEM),
    ).toBe('');
  });
  it('assemble does not repeat the pinned memory on the thread start, and still does off it', async () => {
    const memory = `${HEADER}\n\n## Project (PROJECTS/kitchen.md)\n- Budget is 20,000 pounds\n\n## Notes (THREADS/t.md)\n- Ranked fact`;
    const src = (withThread: boolean) => ({
      conversation: async () => [],
      sources: async () => '',
      memory: async () => memory,
      ...(withThread && {
        thread: async () => ({ system: SYSTEM, history: [{ role: 'user' as const, content: 'q' }] }),
      }),
    });
    const on = await assemble({
      policy: FULL_CONTEXT,
      role: 'Editor',
      input: 'q',
      upstream: [],
      src: src(true),
    });
    const all = on.messages.map((m) => m.content).join('\n');
    expect(on.system).toContain('Budget is 20,000');
    expect(all).not.toContain('Budget is 20,000');
    expect(all).toContain('Ranked fact');
    const off = await assemble({
      policy: FULL_CONTEXT,
      role: 'Editor',
      input: 'q',
      upstream: [],
      src: src(false),
    });
    expect(off.system).toContain('Budget is 20,000');
  });
});
