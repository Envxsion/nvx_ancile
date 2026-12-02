/**
 * A compiler line on Windows names its file with a drive colon (`C:\proj\src\a.c:12:5: error: ...`). The colon after
 * the drive is part of the file, not the start of the line and column, so such lines must still be read, grouped by
 * file, and shown with the whole path.
 */
import { describe, expect, it } from 'vitest';
import { foldBuild } from '../../src/saver/build';

/** The shape of a real gcc or clang run: a header line, the source line, a caret, for each error. */
function run(files: string[], each: number): string {
  const out: string[] = [];
  for (const f of files)
    for (let i = 0; i < each; i++)
      out.push(
        `${f}:${40 + i}:${12 + (i % 5)}: error: implicit declaration of function 'dial_peer'`,
        `   ${40 + i} |     sock_t s = dial_peer(addr);`,
        '      |     ^~~~~~',
      );
  out.push('make: *** [Makefile:88: build/conn.o] Error 1');
  return out.join('\n');
}

describe('a build output with Windows paths', () => {
  it('reads gcc and clang lines whose file starts with a drive, and keeps the drive in the file', () => {
    const out = foldBuild(run([String.raw`C:\proj\src\net\conn.c`], 20));
    expect(out).not.toBeNull();
    expect(out).toContain(String.raw`C:\proj\src\net\conn.c: 20 diagnostics`);
    expect(out).toContain(String.raw`First: C:\proj\src\net\conn.c:40:12`);
    expect(out).toContain('make: *** [Makefile:88: build/conn.o] Error 1');
  });

  it('groups two drives and a relative path apart, each by its whole file', () => {
    const files = [String.raw`C:\a\x.c`, String.raw`D:\b\y.c`, 'src/z.c'];
    const out = foldBuild(run(files, 10)) ?? '';
    for (const f of files) expect(out).toContain(`${f}: 10 diagnostics`);
  });

  it('reads the same output from a Unix path as before', () => {
    const out = foldBuild(run(['src/net/conn.c'], 20)) ?? '';
    expect(out).toContain('src/net/conn.c: 20 diagnostics');
  });
});
