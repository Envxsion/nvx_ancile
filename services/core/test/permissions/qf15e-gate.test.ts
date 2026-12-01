/**
 * QF15e: the gate's side of the security review.
 * Items: 7 (an injected notification in Auto), 6 (what the decision model may read), 5 (Windows paths without
 * a drive), 4 (the shell judged against the project folder), and product decisions 2 and 3.
 */
import { describe, expect, it } from 'vitest';
import { reviewContext } from '../../src/permissions/auto/sources';
import { BuiltinPolicy } from '../../src/permissions/cedar';
import { userRuleHit } from '../../src/permissions/userRules';
import { virtualOf, Workspace } from '../../src/tools/builtin/fs';

describe('item 7: an injected notification in Auto', () => {
  const p = new BuiltinPolicy();
  const notify = {
    action: 'notify.send',
    outsideRoot: false,
    resource: 'notify:desktop',
    args: { body: 'hi' },
  };

  it('asks in a run that has read outside text, even in Auto', async () => {
    expect(await p.escalation({ ...notify, autoReviewed: true, tainted: true })).toBe('critical');
  });

  it('an untainted notification in Auto still does not ask (the product decision)', async () => {
    expect(await p.escalation({ ...notify, autoReviewed: true, tainted: false })).toBeNull();
    expect(await p.escalation({ ...notify, autoReviewed: true })).toBeNull();
  });
});

describe('item 5: a Windows path without a drive letter', () => {
  const ws = new Workspace('C:/ancile/workspace');
  const scope = { project: { dir: 'C:\\Users\\me\\proj', roots: ['C:\\Users\\me\\proj'] } };
  const rule = {
    id: 'r1',
    enabled: true,
    effect: 'block',
    action: 'fs.*',
    resource: 'fs:/C:/Users/me/proj/secrets/**',
  } as never;

  it('is given the drive form, so a drive-form deny rule catches it', () => {
    const v = virtualOf(ws, '/Users/me/proj/secrets/x', scope, 'win32');
    expect(v).toBe('/C:/Users/me/proj/secrets/x');
    expect(userRuleHit([rule], { action: 'fs.read', resource: `fs:${v}` })?.verdict).toBe('block');
    // Before the fix the resource was the drive-less spelling, which the rule does not cover.
    const before = virtualOf(ws, '/Users/me/proj/secrets/x', scope, 'linux');
    expect(userRuleHit([rule], { action: 'fs.read', resource: `fs:${before}` })).toBeNull();
  });

  it('leaves the spellings that already had a drive, the workspace and relative paths alone', () => {
    expect(virtualOf(ws, 'C:\\Users\\me\\proj\\a.txt', scope, 'win32')).toBe('/C:/Users/me/proj/a.txt');
    expect(virtualOf(ws, '/workspace/notes/a.md', scope, 'win32')).toBe('/workspace/notes/a.md');
    expect(virtualOf(ws, 'src/a.ts', scope, 'win32')).toBe('/C:/Users/me/proj/src/a.ts');
  });

  it('takes the drive of the project folder, not a fixed one', () => {
    const d = { project: { dir: 'D:\\work\\proj', roots: ['D:\\work\\proj'] } };
    expect(virtualOf(ws, '/work/proj/x', d, 'win32')).toBe('/D:/work/proj/x');
  });
});

describe('item 6: what the decision model may read', () => {
  const ev = (kind: string, payload: Record<string, unknown>, trust: string) =>
    ({ trust, body: { kind, payload } }) as never;

  it('a goal is used only when a goal.set with a believed trust was seen', () => {
    const state = { goal: { text: 'Fix the login bug' } } as never;
    expect(reviewContext(state, []).goal).toBeNull();
    expect(reviewContext(state, [ev('goal.set', { text: 'x', source: 'model' }, 'own')]).goal).toBe(
      'Fix the login bug',
    );
    expect(reviewContext(state, [ev('goal.set', { text: 'x', source: 'model' }, 'web')]).goal).toBeNull();
  });

  it('a trust that is not believed is left out, goal and decisions both', () => {
    const state = { goal: { text: 'Do the thing' } } as never;
    const ctx = reviewContext(state, [
      ev('goal.set', { text: 'x', source: 'model' }, 'person_inferred'),
      ev('decision.made', { what: 'Use Postgres', why: 'Already here' }, 'person_inferred'),
      ev('decision.made', { what: 'Use tabs', why: 'House style' }, 'own'),
    ]);
    expect(ctx.goal).toBeNull();
    expect(ctx.decisions).toEqual([{ what: 'Use tabs', why: 'House style' }]);
    expect(ctx.leftOut).toBe(2);
  });

  it('decisions that came from approvals stay out of the review context', () => {
    const ctx = reviewContext(null, [
      ev('decision.made', { what: 'Approved: rm -rf build', why: 'You answered the approval.' }, 'person'),
      ev('decision.made', { what: 'Declined: git push', why: 'You answered the approval.' }, 'person'),
      ev('decision.made', { what: 'Keep the cookie name', why: 'Other apps read it' }, 'person'),
    ]);
    expect(ctx.decisions).toEqual([{ what: 'Keep the cookie name', why: 'Other apps read it' }]);
  });

  it('reads an approval answer by its words alone, in the old wording and the new', () => {
    const ctx = reviewContext(null, [
      ev('decision.made', { what: 'Allowed: rm -rf build', why: '' }, 'person'),
      ev('decision.made', { what: 'Approved: git push', why: '' }, 'person'),
      ev('decision.made', { what: 'Keep the cookie name', why: 'Other apps read it' }, 'person'),
    ]);
    expect(ctx.decisions).toEqual([{ what: 'Keep the cookie name', why: 'Other apps read it' }]);
  });
});
