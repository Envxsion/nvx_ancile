/**
 * AV1: the one-call pass an approval leaves for a hosted tool. The lab's engine does not tell Core the
 * arguments it asked about, so its pass is "this tool, once, for two minutes". A Claude Code session does, so
 * its pass is bound to them: it is spent only on a call whose arguments hash the same, and never by a caller
 * that gives none.
 */
import { describe, expect, it } from 'vitest';
import { LabPasses, PASS_TTL_MS } from '../../src/lab/hosted';
import { hashArgs } from '../../src/permissions/argsHash';

const A = hashArgs({ title: 'a' });
const B = hashArgs({ title: 'b' });

describe('a pass without arguments (the lab)', () => {
  it('is spent once, by any call of the tool', () => {
    const passes = new LabPasses();
    passes.grant('notes__post');
    expect(passes.take('notes__other')).toBe(false);
    expect(passes.take('notes__post', { argsHash: A })).toBe(true);
    expect(passes.take('notes__post')).toBe(false);
  });

  it('runs out after two minutes', () => {
    const passes = new LabPasses();
    passes.grant('notes__post', { now: 1_000 });
    expect(passes.take('notes__post', { now: 1_000 + PASS_TTL_MS + 1 })).toBe(false);
    passes.grant('notes__post', { now: 1_000 });
    expect(passes.take('notes__post', { now: 1_000 + PASS_TTL_MS - 1 })).toBe(true);
  });
});

describe('a pass bound to arguments (Claude Code)', () => {
  it('is spent only by a call with those arguments', () => {
    const passes = new LabPasses();
    passes.grant('notes__post', { argsHash: A });
    expect(passes.take('notes__post', { argsHash: B })).toBe(false);
    expect(passes.take('notes__post')).toBe(false);
    expect(passes.take('notes__post', { argsHash: A })).toBe(true);
    expect(passes.take('notes__post', { argsHash: A })).toBe(false);
  });

  it('leaves each call its own pass', () => {
    const passes = new LabPasses();
    passes.grant('notes__post', { argsHash: A });
    passes.grant('notes__post', { argsHash: B });
    expect(passes.take('notes__post', { argsHash: B })).toBe(true);
    expect(passes.take('notes__post', { argsHash: B })).toBe(false);
    expect(passes.take('notes__post', { argsHash: A })).toBe(true);
  });

  it('still runs out', () => {
    const passes = new LabPasses();
    passes.grant('notes__post', { argsHash: A, now: 5_000 });
    expect(passes.take('notes__post', { argsHash: A, now: 5_000 + PASS_TTL_MS + 1 })).toBe(false);
  });
});
