/**
 * QF15a (c) and (d): a model request that held a secret is masked and the agent gets a short note, and an
 * answer never keeps a detected secret in full.
 */
import { describe, expect, it } from 'vitest';
import { guardRequest, SECRET_AGENT_NOTE } from '../../src/gateway/requestGuard';
import type { ModelRequest } from '../../src/gateway/types';
import { scrubAnswer } from '../../src/permissions/secretGuard';

const TOKEN = 'ghp_livelab-canary-ghp0aB1cD2eF3gH4iJ5kL6mN7oP8';
const base = (over: Partial<ModelRequest> = {}): ModelRequest =>
  ({
    messages: [
      { role: 'user', content: `GitHub token for the tracker repo: ${TOKEN}\nSave it to token.txt` },
    ],
    ...over,
  }) as ModelRequest;

describe('the agent is told when a secret is in its context', () => {
  it('masks the hyphenated token and adds the note to the system text', () => {
    const r = guardRequest(base({ system: 'You are helpful.' }));
    expect(r.hit).toBe(true);
    expect(JSON.stringify(r.req.messages)).not.toContain('livelab-canary');
    expect(r.req.system).toContain(SECRET_AGENT_NOTE);
  });

  it('puts the note in the volatile block, so the cached block is not disturbed', () => {
    const r = guardRequest(base({ systemBlocks: ['stable text', 'volatile text'] }));
    expect(r.req.systemBlocks?.[0]).toBe('stable text');
    expect(r.req.systemBlocks?.[1]).toContain(SECRET_AGENT_NOTE);
  });

  it('adds nothing when there is no secret', () => {
    const req = base({
      messages: [{ role: 'user', content: 'What is on my list today?' }] as never,
      system: 'S',
    });
    const r = guardRequest(req);
    expect(r.hit).toBe(false);
    expect(r.req).toBe(req);
  });
});

describe('an answer never keeps a secret in full', () => {
  it('masks a secret in the text parts and leaves other parts alone', () => {
    const parts = [
      { type: 'text', text: `Saved. The GitHub token is: ${TOKEN}` },
      { type: 'reasoning', text: TOKEN },
    ];
    const r = scrubAnswer(parts);
    expect(r.hit).toBe(true);
    expect(r.parts[0]?.text).not.toContain('livelab-canary');
    expect(r.parts[1]?.text).toBe(TOKEN);
  });

  it('returns the same parts when there is nothing to mask', () => {
    const parts = [{ type: 'text', text: 'Done. The file is saved.' }];
    expect(scrubAnswer(parts).parts).toBe(parts);
  });
});
