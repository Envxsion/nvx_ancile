/**
 * QF15g item 3: the read-only list, with a gate rooted at an allowed subfolder of a limited folder. (The floor
 * itself is tested through the gate in qf15g-reach.test.ts; this is the second line.)
 */
import { describe, expect, it } from 'vitest';
import { readOnlyShell } from '../../src/permissions/auto/readonly';

describe('item 3: version-control output that could hold excluded files is not read-only', () => {
  const ctx = { root: '/home/me/proj/src', roots: ['/home/me/proj/src'], limited: true };
  for (const c of [
    'git log -p',
    'git show HEAD',
    'git show HEAD:secret.txt',
    'git diff',
    'git log --full-diff',
  ])
    it(`${c} is not read-only when the notebook reaches only some of the folder`, () => {
      expect(readOnlyShell(c, ctx)).toBeNull();
    });
  it('status and an unpatched log still are', () => {
    expect(readOnlyShell('git status', ctx)?.rule).toBe('readonly.git');
    expect(readOnlyShell('git log --oneline', ctx)?.rule).toBe('readonly.git');
  });
  it('a folder that reaches everything is as before', () => {
    expect(readOnlyShell('git log -p', { root: '/home/me/proj', roots: ['/home/me/proj'] })?.rule).toBe(
      'readonly.git',
    );
  });
});
