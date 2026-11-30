/**
 * PT3: folder rules compare paths the way the disk does. Windows ignores
 * case; macOS does too unless the root's volume is case-sensitive; Linux is
 * exact; Windows and macOS compare Unicode as NFC; a drive that cannot be
 * checked fails closed. Every platform is faked, so this runs the same on
 * any host.
 */
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  type CaseMode,
  type CaseProbe,
  cachedProbe,
  caseModeOf,
  comparisonKey,
  defaultCaseMode,
  forgetCaseModes,
  isCoveredPath,
  isInsidePath,
  isSamePath,
  knownCaseMode,
  makeProbe,
  type ProbeFs,
  partsBelow,
  probeVolume,
} from '../../src/files/pathrules';

const NFC = 'caf\u00e9';
const NFD = 'cafe\u0301';

describe('platform defaults', () => {
  it('ignores case on Windows and macOS and not elsewhere', () => {
    expect(defaultCaseMode('win32')).toBe('insensitive');
    expect(defaultCaseMode('darwin')).toBe('insensitive');
    expect(defaultCaseMode('linux')).toBe('sensitive');
    expect(defaultCaseMode('freebsd')).toBe('sensitive');
  });

  it('keys are NFC on Windows and macOS only', () => {
    expect(comparisonKey(NFD, 'darwin', false)).toBe(NFC);
    expect(comparisonKey(NFD, 'win32', false)).toBe(NFC);
    expect(comparisonKey(NFD, 'linux', false)).toBe(NFD);
    expect(comparisonKey('Proj', 'darwin', true)).toBe('proj');
    expect(comparisonKey('Proj', 'darwin', false)).toBe('Proj');
  });
});

describe('inside, by whole segments', () => {
  it('on macOS a case variant of the root holds the path', () => {
    expect(isInsidePath('/Users/x/Proj/secret', '/Users/x/proj', 'darwin')).toBe(true);
    expect(isInsidePath('/users/X/PROJ', '/Users/x/proj', 'darwin')).toBe(true);
    expect(isInsidePath('/Users/x/Proj-evil/secret', '/Users/x/proj', 'darwin')).toBe(false);
    expect(isInsidePath('/Users/x', '/Users/x/proj', 'darwin')).toBe(false);
  });

  it('on a case-sensitive macOS volume a different capital is a different folder', () => {
    expect(isInsidePath('/Volumes/Work/Proj/secret', '/Volumes/Work/proj', 'darwin', 'sensitive')).toBe(
      false,
    );
    expect(isInsidePath('/Volumes/Work/proj/secret', '/Volumes/Work/proj', 'darwin', 'sensitive')).toBe(true);
  });

  it('on Linux the match is exact', () => {
    expect(isInsidePath('/home/x/Proj/secret', '/home/x/proj', 'linux')).toBe(false);
    expect(isInsidePath('/home/x/proj/secret', '/home/x/proj', 'linux')).toBe(true);
    expect(isInsidePath('/home/x/proj-evil', '/home/x/proj', 'linux')).toBe(false);
  });

  it('on Windows case, drive letter and slash direction do not matter', () => {
    expect(isInsidePath('C:\\Work\\Labs\\A\\x', 'c:/work/labs/a', 'win32')).toBe(true);
    expect(isInsidePath('C:\\Work\\Labs\\AB\\x', 'c:\\work\\labs\\a', 'win32')).toBe(false);
    expect(isInsidePath('D:\\Work\\Labs\\A', 'C:\\Work\\Labs\\A', 'win32')).toBe(false);
    expect(isInsidePath('\\\\Srv\\Share\\a\\b', '\\\\srv\\share\\A', 'win32')).toBe(true);
    expect(isInsidePath('\\\\Srv\\Other\\a', '\\\\srv\\share', 'win32')).toBe(false);
  });

  it('reads a Windows-shaped path as one on any host', () => {
    expect(isInsidePath('C:\\Work\\Labs\\A\\x', 'c:\\work\\labs\\a', 'darwin')).toBe(true);
    expect(isInsidePath('C:\\Work\\Labs\\A\\x', 'c:\\work\\labs\\a', 'linux')).toBe(false);
  });

  it('treats the same name composed or decomposed as one name on macOS and Windows only', () => {
    expect(isInsidePath(`/Users/x/${NFD}/a`, `/Users/x/${NFC}`, 'darwin')).toBe(true);
    expect(isInsidePath(`/Users/x/${NFC}/a`, `/Users/x/${NFD}`, 'darwin', 'sensitive')).toBe(true);
    expect(isInsidePath(`C:\\x\\${NFD}\\a`, `C:\\x\\${NFC}`, 'win32')).toBe(true);
    expect(isInsidePath(`/home/x/${NFD}/a`, `/home/x/${NFC}`, 'linux')).toBe(false);
  });

  it('resolves "." and ".." and trailing slashes, and a relative path is never inside', () => {
    expect(isInsidePath('/a/b/./c/', '/a/b', 'linux')).toBe(true);
    expect(isInsidePath('/a/b/../c', '/a/b', 'linux')).toBe(false);
    expect(isInsidePath('/a/b/c/..', '/a/b/c', 'linux')).toBe(false);
    expect(isInsidePath('b/c', 'b', 'linux')).toBe(false);
    expect(isInsidePath('/anything', '/', 'linux')).toBe(true);
    expect(isInsidePath('C:\\x', 'C:\\', 'win32')).toBe(true);
  });

  it('a name that starts with two dots is a name, not a way out', () => {
    expect(isInsidePath('/a/b/..c/d', '/a/b', 'linux')).toBe(true);
  });
});

describe('when the volume cannot be checked, it fails closed', () => {
  it('grants access only on an exact match', () => {
    expect(isInsidePath('/Users/x/Proj/a', '/Users/x/proj', 'darwin', 'unknown')).toBe(false);
    expect(isInsidePath('/Users/x/proj/a', '/Users/x/proj', 'darwin', 'unknown')).toBe(true);
  });

  it('protects whatever matches without case', () => {
    expect(isCoveredPath('/Users/x/Proj/a', '/Users/x/proj', 'darwin', 'unknown')).toBe(true);
    expect(isSamePath('/Users/x/PROJ', '/Users/x/proj', 'darwin', 'unknown')).toBe(true);
    expect(isCoveredPath('/Users/x/Proj/a', '/Users/x/proj', 'darwin', 'sensitive')).toBe(false);
    expect(isSamePath('/Users/x/PROJ', '/Users/x/proj', 'darwin', 'sensitive')).toBe(false);
    expect(isSamePath('/home/x/PROJ', '/home/x/proj', 'linux')).toBe(false);
  });
});

describe('the part of a path below its root', () => {
  it('keeps the spelling it was given', () => {
    expect(partsBelow('/Users/x/Proj/Docs/A.md', '/users/x/proj', 'darwin')).toEqual(['Docs', 'A.md']);
    expect(partsBelow('/Users/x/proj', '/Users/x/proj', 'darwin')).toEqual([]);
    expect(partsBelow('/Users/x/Proj/a', '/Users/x/proj', 'linux')).toBeNull();
    expect(partsBelow('C:\\Ws\\Sub\\f.txt', 'c:\\ws', 'win32')).toEqual(['Sub', 'f.txt']);
  });
});

/** A disk that ignores case: a name and its case-flipped twin are one entry. */
function fakeDisk(
  kind: 'insensitive' | 'sensitive' | 'broken',
  entries: string[],
  root = '/vol/root',
): ProbeFs {
  const inos = new Map<string, number>();
  for (const [i, e] of entries.entries()) inos.set(`${root}/${e}`, i + 1);
  inos.set(root, 100);
  const fold = (p: string) => (kind === 'insensitive' ? p.toLowerCase() : p);
  const lookup = (p: string) => {
    for (const [k, v] of inos) if (fold(k) === fold(p)) return v;
    return undefined;
  };
  return {
    async lstat(p) {
      if (kind === 'broken') throw Object.assign(new Error('denied'), { code: 'EACCES' });
      const ino = lookup(p);
      if (ino === undefined) throw Object.assign(new Error('missing'), { code: 'ENOENT' });
      return { dev: 1, ino };
    },
    async *names(dir) {
      if (kind === 'broken') throw Object.assign(new Error('denied'), { code: 'EACCES' });
      if (dir === root) yield* entries;
    },
  };
}

describe('probing a volume', () => {
  it('finds a volume that ignores case: the flipped name is the same entry', async () => {
    expect(await makeProbe(fakeDisk('insensitive', ['Readme.md']))('/vol/root')).toBe('insensitive');
  });

  it('finds a case-sensitive volume: the flipped name is not there', async () => {
    expect(await makeProbe(fakeDisk('sensitive', ['Readme.md']))('/vol/root')).toBe('sensitive');
  });

  it('skips entries that have no letters, and tries the next one', async () => {
    expect(await makeProbe(fakeDisk('sensitive', ['1234', '.5', 'Src']))('/vol/root')).toBe('sensitive');
  });

  it('is unknown when the disk cannot be read', async () => {
    expect(await makeProbe(fakeDisk('broken', ['Readme.md']))('/vol/root')).toBe('unknown');
  });

  it('is unknown when nothing it can flip exists', async () => {
    expect(await makeProbe(fakeDisk('insensitive', []))('/')).toBe('unknown');
  });

  it('asks the root by its own name when the folder is empty', async () => {
    expect(await makeProbe(fakeDisk('insensitive', [], '/vol/Root'))('/vol/Root')).toBe('insensitive');
    expect(await makeProbe(fakeDisk('sensitive', [], '/vol/Root'))('/vol/Root')).toBe('sensitive');
  });

  it('trusts what is inside a mount point over the mount point\u0027s own name', async () => {
    // /Volumes/Work is looked up on the boot volume (ignores case); its contents are on its own volume (does not).
    const disk: ProbeFs = {
      async lstat(p) {
        if (p === '/Volumes/Work') return { dev: 1, ino: 5 };
        if (p === '/Volumes/wORK') return { dev: 1, ino: 5 };
        if (p === '/Volumes/Work/Readme.md') return { dev: 2, ino: 9 };
        throw Object.assign(new Error('missing'), { code: 'ENOENT' });
      },
      async *names() {
        yield 'Readme.md';
      },
    };
    expect(await makeProbe(disk)('/Volumes/Work')).toBe('sensitive');
  });

  it('a different entry with the flipped name is a case-sensitive volume', async () => {
    const disk: ProbeFs = {
      async lstat(p) {
        return { dev: 1, ino: p.endsWith('README') ? 2 : 1 };
      },
      async *names() {
        yield 'readme';
      },
    };
    expect(await makeProbe(disk)('/r')).toBe('sensitive');
  });
});

describe('the real disk', () => {
  let dir: string;
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'pt3-'));
    mkdirSync(join(dir, 'Inner'));
    writeFileSync(join(dir, 'Probe.txt'), 'x');
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it('says what this machine does with a file in other capitals', async () => {
    const ignoresCase = existsSync(join(dir, 'pROBE.TXT'));
    expect(await probeVolume(dir)).toBe(ignoresCase ? 'insensitive' : 'sensitive');
  });

  it('is unknown for a folder that is not there', async () => {
    expect(await probeVolume(join(dir, 'nowhere'))).toBe('unknown');
  });
});

describe('caseModeOf', () => {
  const answer = (mode: CaseMode): CaseProbe => {
    return async () => mode;
  };

  it('Windows is always case-blind and never asks a probe', async () => {
    expect(await caseModeOf('/r', 'win32', answer('sensitive'))).toBe('insensitive');
    expect(await caseModeOf('/r', 'win32')).toBe('insensitive');
  });

  it('Linux uses the probe, so a vfat, exFAT or casefold mount is caught', async () => {
    expect(await caseModeOf('/mnt/usb', 'linux', answer('insensitive'))).toBe('insensitive');
    expect(await caseModeOf('/home/x', 'linux', answer('sensitive'))).toBe('sensitive');
    expect(await caseModeOf('/mnt/x', 'linux', answer('unknown'))).toBe('unknown');
  });

  // Skipped on a real Linux host: the "faked" platform is then the real one, so the default
  // is replaced by a probe of this disk and the claim being tested cannot be shown.
  it.skipIf(process.platform === 'linux')(
    'a faked Linux with no probe is exact and does not touch this disk',
    async () => {
      expect(await caseModeOf('/nowhere', 'linux')).toBe('sensitive');
    },
  );

  it('uses the probe on macOS, and treats a probe that throws as unknown', async () => {
    expect(await caseModeOf('/r', 'darwin', answer('sensitive'))).toBe('sensitive');
    expect(await caseModeOf('/r', 'darwin', answer('insensitive'))).toBe('insensitive');
    expect(
      await caseModeOf('/r', 'darwin', async () => {
        throw new Error('boom');
      }),
    ).toBe('unknown');
  });

  // Skipped on a real Mac for the same reason: there "macOS" is the real platform and probes the disk.
  it.skipIf(process.platform === 'darwin')(
    'a faked macOS with no probe takes the default and does not touch this disk',
    async () => {
      forgetCaseModes();
      expect(await caseModeOf('/nowhere', 'darwin')).toBe('insensitive');
    },
  );
});

describe('remembering a probe', () => {
  it('keeps an answer for five minutes per root, then asks again', async () => {
    let at = 1_000;
    let asked = 0;
    const probe = cachedProbe(
      async () => {
        asked++;
        return 'sensitive';
      },
      () => at,
    );
    expect(await probe('/a')).toBe('sensitive');
    expect(await probe('/a')).toBe('sensitive');
    expect(asked).toBe(1);
    await probe('/b');
    expect(asked).toBe(2);
    at += 5 * 60_000 + 1;
    await probe('/a');
    expect(asked).toBe(3);
  });

  it('never keeps unknown, so the next call tries again', async () => {
    let asked = 0;
    const probe = cachedProbe(async () => {
      asked++;
      return 'unknown';
    });
    await probe('/a');
    await probe('/a');
    expect(asked).toBe(2);
  });
});

describe('a Linux mount, probed like macOS', () => {
  const usb = '/media/usb/Work';

  it('an exFAT or vfat mount ignores case: the flipped name is the same entry', async () => {
    const probe = makeProbe(fakeDisk('insensitive', ['Notes.txt'], usb));
    const mode = await caseModeOf(usb, 'linux', probe);
    expect(mode).toBe('insensitive');
    expect(isInsidePath('/media/usb/WORK/secret', usb, 'linux', mode)).toBe(true);
    expect(isSamePath('/media/usb/work', usb, 'linux', mode)).toBe(true);
  });

  it('an ordinary ext4 or btrfs folder tells case apart, so it is exact', async () => {
    const probe = makeProbe(fakeDisk('sensitive', ['Notes.txt'], usb));
    const mode = await caseModeOf(usb, 'linux', probe);
    expect(mode).toBe('sensitive');
    expect(isInsidePath('/media/usb/WORK/secret', usb, 'linux', mode)).toBe(false);
    expect(isSamePath('/media/usb/work', usb, 'linux', mode)).toBe(false);
  });

  it('a mount that cannot be read fails closed: exact to let a path in, ignoring case to protect one', async () => {
    const probe = makeProbe(fakeDisk('broken', ['Notes.txt'], usb));
    const mode = await caseModeOf(usb, 'linux', probe);
    expect(mode).toBe('unknown');
    expect(isInsidePath('/media/usb/WORK/secret', usb, 'linux', mode)).toBe(false);
    expect(isInsidePath('/media/usb/Work/secret', usb, 'linux', mode)).toBe(true);
    expect(isCoveredPath('/media/usb/WORK/secret', usb, 'linux', mode)).toBe(true);
    expect(isSamePath('/media/usb/work', usb, 'linux', mode)).toBe(true);
  });

  it('keeps names as stored: no NFC on Linux, even on a mount that ignores case', () => {
    expect(isInsidePath(`/media/usb/${NFD}/a`, `/media/usb/${NFC}`, 'linux', 'insensitive')).toBe(false);
  });
});

describe('code that cannot wait for a probe', () => {
  it('says unknown at first, starts the probe, and knows the answer once it is back', async () => {
    let asked = 0;
    const cache = cachedProbe(async () => {
      asked++;
      return 'sensitive';
    });
    // `host` is the machine this really runs on; here it is a Mac.
    expect(knownCaseMode('/r', 'darwin', cache, 'darwin')).toBe('unknown');
    await cache('/r');
    expect(knownCaseMode('/r', 'darwin', cache, 'darwin')).toBe('sensitive');
    expect(asked).toBe(1);
    // The same on Linux, and an answer of "insensitive" is passed on.
    const mount = cachedProbe(async () => 'insensitive');
    expect(knownCaseMode('/mnt/usb', 'linux', mount, 'linux')).toBe('unknown');
    await mount('/mnt/usb');
    expect(knownCaseMode('/mnt/usb', 'linux', mount, 'linux')).toBe('insensitive');
  });

  it('asks the disk once at a time per root', async () => {
    let asked = 0;
    const cache = cachedProbe(async () => {
      asked++;
      await new Promise((r) => setTimeout(r, 5));
      return 'insensitive';
    });
    await Promise.all([cache('/r'), cache('/r'), cache('/r')]);
    expect(asked).toBe(1);
    expect(cache.peek('/r')).toBe('insensitive');
    expect(cache.peek('/other')).toBeUndefined();
  });

  it('Windows is always case-blind and a faked platform has no disk to ask, so it is unknown', () => {
    expect(knownCaseMode('C:\\Work', 'win32')).toBe('insensitive');
    const faked = process.platform === 'darwin' ? 'linux' : 'darwin';
    expect(knownCaseMode('/Users/x', faked)).toBe('unknown');
  });
});
