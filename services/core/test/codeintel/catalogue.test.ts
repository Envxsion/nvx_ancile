/**
 * CD1a edges: which language server covers a file, and where it is rooted. Several languages live in one repository
 * (each file goes to its own server), a monorepo has a root per package (the nearest marker wins), and a root is never
 * above the part of the project folder the notebook may reach. Windows paths and letter case are the disk's.
 */
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { rootFor, SERVERS, serverForFile, serverPlatform } from '../../src/codeintel/catalogue';

const has = (...files: string[]) => {
  const set = new Set(files.map((f) => resolve(f)));
  return async (p: string) => set.has(resolve(p));
};

describe('which server covers a file', () => {
  it('sends each language to its own server, whatever the case of the extension', () => {
    const id = (f: string) => serverForFile(f)?.def.id;
    expect(id('src/a.ts')).toBe('typescript');
    expect(id('src/App.TSX')).toBe('typescript');
    expect(id('scripts/run.mjs')).toBe('typescript');
    expect(id('app/main.py')).toBe('python');
    expect(id('stubs/m.pyi')).toBe('python');
    expect(id('crates/x/src/lib.rs')).toBe('rust');
    expect(id('cmd/x/main.go')).toBe('go');
    expect(id('README.md')).toBeUndefined();
    expect(id('Makefile')).toBeUndefined();
    expect(id('.ts')).toBeUndefined();
    expect(serverForFile('a.tsx')?.languageId).toBe('typescriptreact');
  });

  it('every extension belongs to exactly one server', () => {
    const seen = new Map<string, string>();
    for (const s of SERVERS)
      for (const ext of Object.keys(s.extensions)) {
        expect(seen.get(ext), `${ext} is claimed twice`).toBeUndefined();
        seen.set(ext, s.id);
      }
  });
});

describe('where a server is rooted', () => {
  const ts = SERVERS.find((s) => s.id === 'typescript');
  const py = SERVERS.find((s) => s.id === 'python');
  if (!ts || !py) throw new Error('catalogue');
  const proj = resolve('/work/repo');

  it('is the nearest folder with one of its markers, one root per package of a monorepo', async () => {
    const exists = has(
      join(proj, 'package.json'),
      join(proj, 'packages', 'web', 'package.json'),
      join(proj, 'packages', 'web', 'tsconfig.json'),
    );
    expect(await rootFor(ts, join(proj, 'packages', 'web', 'src', 'a.ts'), proj, exists)).toBe(
      join(proj, 'packages', 'web'),
    );
    expect(await rootFor(ts, join(proj, 'scripts', 'build.ts'), proj, exists)).toBe(proj);
  });

  it('uses different markers for different languages in the same repository', async () => {
    const exists = has(join(proj, 'package.json'), join(proj, 'api', 'pyproject.toml'));
    expect(await rootFor(py, join(proj, 'api', 'app', 'main.py'), proj, exists)).toBe(join(proj, 'api'));
    expect(await rootFor(ts, join(proj, 'api', 'app', 'x.ts'), proj, exists)).toBe(proj);
  });

  it('never goes above the part of the project folder the notebook may reach', async () => {
    // A marker above the allowed part is not the root: the allowed part is.
    const exists = has(join(proj, 'package.json'));
    const allowed = join(proj, 'packages', 'web');
    expect(await rootFor(ts, join(allowed, 'src', 'a.ts'), allowed, exists)).toBe(allowed);
  });

  it('is the ceiling itself when there is no marker at all', async () => {
    expect(await rootFor(ts, join(proj, 'src', 'deep', 'a.ts'), proj, has())).toBe(proj);
  });

  it.runIf(process.platform === 'win32')(
    'treats the drive letter and folder names without regard to case (Windows)',
    async () => {
      const lower = resolve('c:/work/repo');
      const upper = lower.replace(/^./, (c) => c.toUpperCase());
      const exists = has(join(upper, 'package.json'));
      const root = await rootFor(ts, join(lower, 'src', 'a.ts'), upper, exists);
      expect(root.toLowerCase()).toBe(upper.toLowerCase());
    },
  );
});

describe('the platform a server is fetched for', () => {
  it('names the six computers a server is published for, and none other', () => {
    expect(serverPlatform('win32', 'x64')).toBe('win32-x64');
    expect(serverPlatform('darwin', 'arm64')).toBe('darwin-arm64');
    expect(serverPlatform('linux', 'x64')).toBe('linux-x64');
    expect(serverPlatform('freebsd', 'x64')).toBeNull();
    expect(serverPlatform('linux', 'ia32')).toBeNull();
  });
});
