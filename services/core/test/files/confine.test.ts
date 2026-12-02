/**
 * SC1: one agent can never write into another notebook's folder through a
 * symlink, a junction or "..". Every refusal is the typed fs.path_escape;
 * a normal write inside the root works.
 */
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  confinedRemove,
  confinedRename,
  confinedWrite,
  confineEntry,
  confineRead,
  isInside,
  PATH_ESCAPE,
} from '../../src/files/confine';
import type { CaseMode, CaseProbe } from '../../src/files/pathrules';
import { fsTools, Workspace } from '../../src/tools/builtin/fs';

let base: string;
let a: string;
let b: string;
let canLink = true;
let canJunction = process.platform === 'win32';
/** A link to a folder in another notebook: a symlink, or a junction where symlinks are not allowed. */
let dirLink: string | null = null;

beforeAll(() => {
  // The real spelling: a hosted Windows runner reaches its temp folder by a short name, and these rules are about case, not names.
  base = realpathSync.native(mkdtempSync(join(tmpdir(), 'sc1-')));
  a = join(base, 'labs', 'A');
  b = join(base, 'labs', 'B');
  mkdirSync(a, { recursive: true });
  mkdirSync(b, { recursive: true });
  writeFileSync(join(b, 'secret.txt'), 'B only');
  try {
    symlinkSync(b, join(a, 'dirlink'), 'dir');
    symlinkSync(join(b, 'secret.txt'), join(a, 'filelink'), 'file');
    symlinkSync(join(base, 'nowhere'), join(a, 'dangling'), 'file');
  } catch {
    canLink = false; // no symlink right on this machine (Windows without developer mode)
  }
  if (canJunction) {
    try {
      symlinkSync(b, join(a, 'junction'), 'junction');
    } catch {
      canJunction = false;
    }
  }
  dirLink = canLink ? 'dirlink' : canJunction ? 'junction' : null;
});

afterAll(() => rmSync(base, { recursive: true, force: true }));

const refused = (p: Promise<unknown>) => expect(p).rejects.toMatchObject({ code: PATH_ESCAPE, status: 403 });

describe('confinement to the roots an agent may use', () => {
  it('lets an ordinary write, rename and delete inside the root through', async () => {
    const p = await confinedWrite('notes/one.md', [a], 'hello', { mkdirp: true });
    expect(readFileSync(p, 'utf8')).toBe('hello');
    await confinedWrite('notes/one.md', [a], 'again');
    expect(readFileSync(p, 'utf8')).toBe('again');
    const moved = await confinedRename('notes/one.md', 'notes/two.md', [a]);
    expect(existsSync(moved)).toBe(true);
    await confinedRemove('notes/two.md', [a]);
    expect(existsSync(moved)).toBe(false);
    expect((await confineRead(join(a, 'notes'), [a])).root).toContain('A');
  });

  it('refuses ".." traversal', async () => {
    await refused(confinedWrite('../B/x.txt', [a], 'x'));
    await refused(confinedWrite(join(a, 'sub', '..', '..', 'B', 'x.txt'), [a], 'x'));
    await refused(confinedRemove('../B/secret.txt', [a]));
    expect(existsSync(join(b, 'x.txt'))).toBe(false);
  });

  it('refuses an absolute path in another notebook, and an unusable path', async () => {
    await refused(confinedWrite(join(b, 'x.txt'), [a], 'x'));
    await refused(confinedWrite('', [a], 'x'));
    await refused(confinedWrite('a\0b', [a], 'x'));
  });

  it('refuses a write through a symlinked folder', async (ctx) => {
    if (!canLink) return ctx.skip();
    await refused(confinedWrite('dirlink/pwned.txt', [a], 'x', { mkdirp: true }));
    expect(existsSync(join(b, 'pwned.txt'))).toBe(false);
  });

  it('refuses a write to a symlinked file, a dangling link, and a read through a link out', async (ctx) => {
    if (!canLink) return ctx.skip();
    await refused(confinedWrite('filelink', [a], 'overwritten'));
    await refused(confinedWrite('dangling', [a], 'x'));
    await refused(confineRead('dirlink/secret.txt', [a]));
    expect(readFileSync(join(b, 'secret.txt'), 'utf8')).toBe('B only');
  });

  it('refuses to make a folder through a link', async (ctx) => {
    if (!canLink) return ctx.skip();
    await refused(confinedWrite('dirlink/newdir/f.txt', [a], 'x', { mkdirp: true }));
    expect(existsSync(join(b, 'newdir'))).toBe(false);
  });

  it('refuses a Windows junction', async (ctx) => {
    if (!canJunction) return ctx.skip();
    await refused(confinedWrite('junction/pwned.txt', [a], 'x'));
    await refused(confinedWrite('junction/deep/pwned.txt', [a], 'x', { mkdirp: true }));
    await refused(confinedRemove('junction/secret.txt', [a]));
    expect(readFileSync(join(b, 'secret.txt'), 'utf8')).toBe('B only');
    expect(existsSync(join(b, 'pwned.txt'))).toBe(false);
  });

  it('refuses a rename across roots and a rename that ends in another notebook', async (ctx) => {
    writeFileSync(join(a, 'mine.txt'), 'mine');
    await refused(confinedRename('mine.txt', join(b, 'mine.txt'), [a]));
    await refused(confinedRename('mine.txt', '../B/mine.txt', [a]));
    // Two roots allowed: moving between them is still refused.
    await refused(confinedRename('mine.txt', join(b, 'mine.txt'), [a, b]));
    if (!dirLink) return ctx.skip();
    await refused(confinedRename('mine.txt', `${dirLink}/mine.txt`, [a]));
    expect(existsSync(join(a, 'mine.txt'))).toBe(true);
  });

  it('refuses to delete through a link, and to delete the root itself', async (ctx) => {
    await refused(confinedRemove(a, [a]));
    if (!dirLink) return ctx.skip();
    await refused(confinedRemove(`${dirLink}/secret.txt`, [a]));
    if (canLink) await refused(confinedRemove('filelink', [a]));
    expect(existsSync(join(b, 'secret.txt'))).toBe(true);
  });

  it('compares without case on Windows and macOS, and exactly on Linux', () => {
    expect(isInside('/Work/Labs/A/x', '/work/labs/a', 'darwin')).toBe(true);
    expect(isInside('C:\\Work\\Labs\\A\\x', 'c:\\work\\labs\\a', 'win32')).toBe(true);
    expect(isInside('C:\\Work\\Labs\\AB\\x', 'c:\\work\\labs\\a', 'win32')).toBe(false);
    expect(isInside('/Work/Labs/A/x', '/work/labs/a', 'linux')).toBe(false);
    expect(isInside('/work/labs/a/x', '/work/labs/a', 'linux')).toBe(true);
    expect(isInside('/work/labs/a-evil', '/work/labs/a', 'linux')).toBe(false);
  });

  it('on Windows an upper-cased path still lands inside, and a sibling in another case does not', async (ctx) => {
    // Skipped off Windows: only there is the real disk blind to capitals (the cases for macOS
    // and Linux below fake the platform and the probe, so they run everywhere).
    if (process.platform !== 'win32') return ctx.skip();
    const shouty = a.toUpperCase();
    const ok = await confineEntry(join(shouty, 'case.txt'), [a]);
    expect(isInside(ok.path, a, 'win32')).toBe(true);
    await refused(confinedWrite(join(b.toUpperCase(), 'x.txt'), [a], 'x'));
  });
});

/**
 * PT3: a path typed in other capitals, or in the other Unicode form, must land
 * where the disk would put it. The platform is faked (macOS) and so is the
 * answer to "does this volume ignore case"; the roots below do not exist, so
 * the host's own realpath cannot fix the capitals before the rules see them.
 */
describe('folder rules compare paths the way the disk does (PT3)', () => {
  const sees =
    (mode: CaseMode): CaseProbe =>
    async () =>
      mode;
  const mac = (mode: CaseMode) => ({ platform: 'darwin' as const, caseProbe: sees(mode) });
  const ghost = () => join(realpathSync.native(base), 'labs', 'Ghost');
  const cased = () => join(realpathSync.native(base), 'labs', 'ghost');

  it('on macOS /Users/x/Proj/secret is inside the root /Users/x/proj', () => {
    expect(isInside('/Users/x/Proj/secret', '/Users/x/proj', 'darwin')).toBe(true);
    expect(isInside('/Users/x/Proj-evil/secret', '/Users/x/proj', 'darwin')).toBe(false);
  });

  it('on a case-sensitive macOS volume it is not', () => {
    expect(isInside('/Users/x/Proj/secret', '/Users/x/proj', 'darwin', 'sensitive')).toBe(false);
    expect(isInside('/Users/x/proj/secret', '/Users/x/proj', 'darwin', 'sensitive')).toBe(true);
  });

  it('a name decomposed (as macOS stores it) matches the same name composed', () => {
    const nfc = 'café';
    const nfd = 'café';
    expect(isInside(`/Users/x/${nfd}/a`, `/Users/x/${nfc}`, 'darwin')).toBe(true);
    expect(isInside(`/Users/x/${nfc}/a`, `/Users/x/${nfd}`, 'darwin')).toBe(true);
    expect(isInside(`/home/x/${nfd}/a`, `/home/x/${nfc}`, 'linux')).toBe(false);
  });

  it('Linux keeps the exact compare', () => {
    expect(isInside('/home/x/Proj/secret', '/home/x/proj', 'linux')).toBe(false);
    expect(isInside('/home/x/proj/secret', '/home/x/proj', 'linux')).toBe(true);
  });

  it('a read in other capitals lands in the root when the volume ignores case', async () => {
    const got = await confineRead(join(cased(), 'f.txt'), [ghost()], mac('insensitive'));
    expect(got.root).toBe(ghost());
    expect((await confineEntry(join(cased(), 'f.txt'), [ghost()], mac('insensitive'))).root).toBe(ghost());
  });

  it('and is refused when the volume is case-sensitive, with the usual hint', async () => {
    await expect(confineRead(join(cased(), 'f.txt'), [ghost()], mac('sensitive'))).rejects.toMatchObject({
      code: PATH_ESCAPE,
      status: 403,
      hint: expect.not.stringContaining('capital'),
    });
    expect((await confineRead(join(ghost(), 'f.txt'), [ghost()], mac('sensitive'))).root).toBe(ghost());
  });

  it('and is refused when the volume cannot be checked, saying why', async () => {
    await expect(confineRead(join(cased(), 'f.txt'), [ghost()], mac('unknown'))).rejects.toMatchObject({
      code: PATH_ESCAPE,
      hint: expect.stringContaining('capital letters'),
    });
    expect((await confineEntry(join(ghost(), 'f.txt'), [ghost()], mac('unknown'))).root).toBe(ghost());
  });

  it('a case variant of a root is that root: it cannot be deleted or moved', async () => {
    const whole = { code: PATH_ESCAPE, detail: expect.stringContaining('whole folder') };
    await expect(confinedRemove(cased(), [ghost()], mac('insensitive'))).rejects.toMatchObject(whole);
    await expect(confinedRename(cased(), 'moved', [ghost()], mac('insensitive'))).rejects.toMatchObject(
      whole,
    );
  });

  it('a root inside another root is protected from its case variant, and more so when unsure', async () => {
    const inner = join(ghost(), 'Guard');
    const target = join(ghost(), 'GUARD');
    const whole = { code: PATH_ESCAPE, detail: expect.stringContaining('whole folder') };
    await expect(confinedRemove(target, [ghost(), inner], mac('insensitive'))).rejects.toMatchObject(whole);
    // The drive cannot be checked: GUARD is let in by an exact match of the outer root, and still protected.
    await expect(confinedRemove(target, [ghost(), inner], mac('unknown'))).rejects.toMatchObject(whole);
    // A case-sensitive volume: GUARD is a different, missing folder, so there is nothing to delete.
    await expect(confinedRemove(target, [ghost(), inner], mac('sensitive'))).rejects.toMatchObject({
      code: 'ENOENT',
    });
  });

  it('Windows ignores a probe: it never tells case apart', async () => {
    const alwaysSensitive = { platform: 'win32' as const, caseProbe: sees('sensitive') };
    expect((await confineRead(join(cased(), 'f.txt'), [ghost()], alwaysSensitive)).root).toBe(ghost());
  });

  const linux = (mode: CaseMode) => ({ platform: 'linux' as const, caseProbe: sees(mode) });

  it('Linux is exact on an ordinary disk', async () => {
    await refused(confineRead(join(cased(), 'f.txt'), [ghost()], linux('sensitive')));
    expect((await confineRead(join(ghost(), 'f.txt'), [ghost()], linux('sensitive'))).root).toBe(ghost());
  });

  it('a Linux mount that ignores case (vfat, exFAT, casefold ext4) is compared without case', async () => {
    expect((await confineRead(join(cased(), 'f.txt'), [ghost()], linux('insensitive'))).root).toBe(ghost());
    await expect(confinedRemove(cased(), [ghost()], linux('insensitive'))).rejects.toMatchObject({
      code: PATH_ESCAPE,
      detail: expect.stringContaining('whole folder'),
    });
  });

  it('a Linux mount that cannot be checked is exact to let a path in and ignores case to protect a root', async () => {
    await expect(confineRead(join(cased(), 'f.txt'), [ghost()], linux('unknown'))).rejects.toMatchObject({
      code: PATH_ESCAPE,
      hint: expect.stringContaining('capital letters'),
    });
    const inner = join(ghost(), 'Guard');
    await expect(
      confinedRemove(join(ghost(), 'GUARD'), [ghost(), inner], linux('unknown')),
    ).rejects.toMatchObject({
      code: PATH_ESCAPE,
      detail: expect.stringContaining('whole folder'),
    });
  });
});

describe('the built-in file tools confine again at execution', () => {
  const run = (name: string, args: unknown) => {
    const ws = new Workspace(a);
    const tool = fsTools(ws).find((t) => t.name === name);
    return tool!.execute(args, { idempotencyKey: 'k', signal: new AbortController().signal });
  };

  it('write, read, list and delete work inside the workspace', async () => {
    await run('fs_write', { path: 'tools/x.txt', content: 'hi' });
    expect(await run('fs_read', { path: 'tools/x.txt' })).toMatchObject({ content: 'hi' });
    expect(await run('fs_list', { path: 'tools' })).toMatchObject({ entries: [{ name: 'x.txt' }] });
    await run('fs_delete', { path: 'tools/x.txt' });
    expect(existsSync(join(a, 'tools', 'x.txt'))).toBe(false);
  });

  it('refuse a link out of the workspace on every tool', async (ctx) => {
    if (!dirLink) return ctx.skip();
    await refused(run('fs_write', { path: `${dirLink}/t.txt`, content: 'x' }));
    await refused(run('fs_read', { path: `${dirLink}/secret.txt` }));
    await refused(run('fs_list', { path: dirLink }));
    await refused(run('fs_delete', { path: `${dirLink}/secret.txt` }));
    expect(readFileSync(join(b, 'secret.txt'), 'utf8')).toBe('B only');
  });
});
