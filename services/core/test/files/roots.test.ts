/**
 * PT3 for the code editor's roots: which root a typed path lands in is
 * decided the way the disk would, so other capitals (or the other Unicode
 * form) cannot reach a folder the editor was not given, or hide one it was.
 * The platform and each volume's answer are faked; the roots do not exist, so
 * the host's realpath cannot fix capitals before the rules see them.
 */
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { CaseMode } from '../../src/files/pathrules';
import { type FileRoot, locate, virtualPath, within } from '../../src/files/roots';

describe('within', () => {
  it('on macOS ignores case, on Linux does not', () => {
    expect(within('/Users/x/Proj/secret', '/Users/x/proj', 'darwin')).toBe(true);
    expect(within('/Users/x/Proj/secret', '/Users/x/proj', 'linux')).toBe(false);
    expect(within('/Users/x/proj/secret', '/Users/x/proj', 'linux')).toBe(true);
    expect(within('/Users/x/Proj-evil', '/Users/x/proj', 'darwin')).toBe(false);
  });

  it('on a case-sensitive macOS volume, or one we cannot check, a different capital is outside', () => {
    expect(within('/Users/x/Proj/secret', '/Users/x/proj', 'darwin', 'sensitive')).toBe(false);
    expect(within('/Users/x/Proj/secret', '/Users/x/proj', 'darwin', 'unknown')).toBe(false);
  });

  it('matches a name decomposed (as macOS stores it) with the same name composed', () => {
    expect(within('/Users/x/cafe\u0301/a', '/Users/x/caf\u00e9', 'darwin')).toBe(true);
    expect(within('/Users/x/cafe\u0301/a', '/Users/x/caf\u00e9', 'linux')).toBe(false);
  });

  it('on Windows ignores case, and a posix host does not change that', () => {
    expect(within('C:\\Repos\\App\\src', 'c:\\repos\\app', 'win32')).toBe(true);
    expect(within('C:\\Repos\\App2', 'c:\\repos\\app', 'win32')).toBe(false);
  });
});

describe('locate and virtualPath', () => {
  let base: string;
  beforeAll(() => {
    base = realpathSync.native(mkdtempSync(join(tmpdir(), 'pt3roots-')));
  });
  afterAll(() => rmSync(base, { recursive: true, force: true }));

  const workspace = () => join(base, 'Ws');
  const repo = () => join(base, 'Ws', 'Repo');
  const roots = (): FileRoot[] => [
    { kind: 'workspace', path: workspace(), label: 'Workspace' },
    { kind: 'repo', path: repo(), label: 'Repo' },
  ];
  const ws = () => ({ dir: workspace(), root: '/workspace' });
  /** The workspace's volume ignores case; the repository's, a separate volume, does not. */
  const probe = async (root: string): Promise<CaseMode> =>
    root.endsWith('Repo') ? 'sensitive' : 'insensitive';

  it('puts a path in other capitals in the root whose volume ignores case', async () => {
    const at = await locate(join(base, 'ws', 'notes.md'), roots(), ws(), 'darwin', probe);
    expect(at?.root.kind).toBe('workspace');
    expect(at?.mode).toBe('insensitive');
  });

  it('does not put it in a root whose volume tells capitals apart', async () => {
    // "ws/repo/a.md" is inside Ws (which ignores case) and not inside Ws/Repo (which does not).
    const at = await locate(join(base, 'ws', 'repo', 'a.md'), roots(), ws(), 'darwin', probe);
    expect(at?.root.kind).toBe('workspace');
    const exact = await locate(join(repo(), 'a.md'), roots(), ws(), 'darwin', probe);
    expect(exact?.root.kind).toBe('repo');
    expect(exact?.mode).toBe('sensitive');
  });

  it('is outside every root when the volume cannot be checked and the capitals differ', async () => {
    const unsure = async (): Promise<CaseMode> => 'unknown';
    expect(await locate(join(base, 'ws', 'notes.md'), roots(), ws(), 'darwin', unsure)).toBeNull();
    expect(await locate(join(workspace(), 'notes.md'), roots(), ws(), 'darwin', unsure)).not.toBeNull();
  });

  it('on Linux the capitals must match', async () => {
    expect(await locate(join(base, 'ws', 'notes.md'), roots(), ws(), 'linux')).toBeNull();
  });

  it('names the workspace path by what is below the root, in the spelling given', () => {
    const root = roots()[0] as FileRoot;
    expect(virtualPath(join(base, 'ws', 'Sub', 'A.md'), root, '/workspace', 'darwin', 'insensitive')).toBe(
      '/workspace/Sub/A.md',
    );
    expect(virtualPath(workspace(), root, '/workspace', 'darwin', 'insensitive')).toBe('/workspace');
  });

  it('never maps a path outside the root onto the workspace', () => {
    const root = roots()[0] as FileRoot;
    const outside = virtualPath(join(base, 'elsewhere', 'x.md'), root, '/workspace', 'linux');
    expect(outside.startsWith('/workspace')).toBe(false);
    expect(outside.endsWith('/elsewhere/x.md')).toBe(true);
  });
});
