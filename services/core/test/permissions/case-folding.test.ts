/**
 * PT3b: permission rules match a path the way the disk compares it. A deny on a
 * folder is not dodged by typing it in other capitals or in the decomposed
 * Unicode form; an allow never reaches further than the disk would; Linux
 * stays exact; a volume that cannot be checked fails closed (a deny still
 * matches, an allow does not). Every platform is faked, so this runs the same
 * on any host. Non-path resources keep their exact matching.
 */
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { CaseMode, CaseProbe } from '../../src/files/pathrules';
import { forgetCaseModes } from '../../src/files/pathrules';
import { CedarPolicy, type CedarPolicySet, loadCedarEvaluator } from '../../src/permissions/cedar';
import { decide } from '../../src/permissions/decide';
import { anchorOf, matchOnDisk } from '../../src/permissions/pathmatch';
import { depsWith, grant, req } from './golden';

const NFC = 'caf\u00e9';
const NFD = 'cafe\u0301';

/** A probe that answers one thing and counts how often it was asked. */
function probe(mode: CaseMode): CaseProbe & { asked: string[] } {
  const asked: string[] = [];
  const p = (async (root: string) => {
    asked.push(root);
    return mode;
  }) as CaseProbe & { asked: string[] };
  p.asked = asked;
  return p;
}

const decideOn = (
  platform: NodeJS.Platform,
  caseProbe: CaseProbe | undefined,
  grants: ReturnType<typeof grant>[],
  resource: string,
  action = 'fs.read',
) =>
  decide(req(action, resource, 'gated'), {
    ...depsWith(grants),
    platform,
    ...(caseProbe && { caseProbe }),
  });

describe('a deny rule catches the path in other capitals', () => {
  const denyWin = grant({ actionPattern: 'fs.*', resourcePattern: 'fs:/C:/Secrets/**', effect: 'deny' });
  const denyMac = grant({
    actionPattern: 'fs.*',
    resourcePattern: 'fs:/Users/me/Secrets/**',
    effect: 'deny',
  });

  it('on Windows, a lower-case spelling of a mixed-case rule is denied', async () => {
    for (const path of ['fs:/c:/secrets/x', 'fs:/C:/SECRETS/x', 'fs:/c:/Secrets/deep/er/x.txt']) {
      const out = await decideOn('win32', undefined, [denyWin], path);
      expect(out, path).toMatchObject({ outcome: 'deny', via: 'grant' });
    }
  });

  it('on Windows, the exact spelling is still denied and a sibling folder is still not', async () => {
    expect(await decideOn('win32', undefined, [denyWin], 'fs:/C:/Secrets/x')).toMatchObject({
      outcome: 'deny',
    });
    expect(await decideOn('win32', undefined, [denyWin], 'fs:/c:/secrets-old/x')).toMatchObject({
      outcome: 'ask',
    });
  });

  it('on macOS, a lower-case spelling is denied', async () => {
    expect(await decideOn('darwin', undefined, [denyMac], 'fs:/users/me/secrets/x')).toMatchObject({
      outcome: 'deny',
      via: 'grant',
    });
  });

  it('on macOS, the decomposed form of an accented folder is the same folder', async () => {
    const deny = grant({
      actionPattern: 'fs.*',
      resourcePattern: `fs:/Users/me/${NFC}/**`,
      effect: 'deny',
    });
    expect(await decideOn('darwin', undefined, [deny], `fs:/Users/me/${NFD}/x`)).toMatchObject({
      outcome: 'deny',
    });
    expect(await decideOn('darwin', undefined, [deny], `fs:/Users/me/${NFD.toUpperCase()}/x`)).toMatchObject({
      outcome: 'deny',
    });
  });

  it('on Windows, the decomposed form of an accented folder is the same folder', async () => {
    const deny = grant({
      actionPattern: 'fs.*',
      resourcePattern: `fs:/D:/${NFC}/**`,
      effect: 'deny',
    });
    expect(await decideOn('win32', undefined, [deny], `fs:/d:/${NFD}/x`)).toMatchObject({ outcome: 'deny' });
  });

  it('on a case-sensitive macOS volume only the Unicode form is the same; a different capital is another folder', async () => {
    const sensitive = probe('sensitive');
    expect(await decideOn('darwin', sensitive, [denyMac], 'fs:/Users/me/secrets/x')).toMatchObject({
      outcome: 'ask',
    });
    const deny = grant({
      actionPattern: 'fs.*',
      resourcePattern: `fs:/Users/me/${NFC}/**`,
      effect: 'deny',
    });
    expect(await decideOn('darwin', sensitive, [deny], `fs:/Users/me/${NFD}/x`)).toMatchObject({
      outcome: 'deny',
    });
  });
});

describe('Linux stays exact', () => {
  const deny = grant({ actionPattern: 'fs.*', resourcePattern: 'fs:/home/me/Secrets/**', effect: 'deny' });

  it('a different capital is a different folder', async () => {
    expect(await decideOn('linux', undefined, [deny], 'fs:/home/me/secrets/x')).toMatchObject({
      outcome: 'ask',
    });
    expect(await decideOn('linux', undefined, [deny], 'fs:/home/me/Secrets/x')).toMatchObject({
      outcome: 'deny',
    });
  });

  it('the decomposed form is a different name', async () => {
    const d = grant({ actionPattern: 'fs.*', resourcePattern: `fs:/home/me/${NFC}/**`, effect: 'deny' });
    expect(await decideOn('linux', undefined, [d], `fs:/home/me/${NFD}/x`)).toMatchObject({ outcome: 'ask' });
  });

  it('a mount that ignores case (casefold ext4, vfat) is caught once the probe says so', async () => {
    const out = await decideOn('linux', probe('insensitive'), [deny], 'fs:/home/me/secrets/x');
    expect(out).toMatchObject({ outcome: 'deny', via: 'grant' });
  });
});

describe('when the volume cannot be checked, a deny still matches and an allow does not', () => {
  const deny = grant({ actionPattern: 'fs.*', resourcePattern: 'fs:/Users/me/Secrets/**', effect: 'deny' });
  const allow = grant({ actionPattern: 'fs.*', resourcePattern: 'fs:/Users/me/Proj/**', effect: 'allow' });

  it('denies on macOS and on Linux', async () => {
    for (const platform of ['darwin', 'linux'] as const) {
      const out = await decideOn(platform, probe('unknown'), [deny], 'fs:/users/me/secrets/x');
      expect(out, platform).toMatchObject({ outcome: 'deny', via: 'grant' });
    }
  });

  it('does not let the allow reach a differently spelled path', async () => {
    for (const platform of ['darwin', 'linux'] as const) {
      const out = await decideOn(platform, probe('unknown'), [allow], 'fs:/Users/me/proj/x');
      expect(out, platform).toMatchObject({ outcome: 'ask' });
    }
  });

  it('a probe that throws is the same as unknown', async () => {
    const broken: CaseProbe = async () => {
      throw new Error('disk gone');
    };
    expect(await decideOn('darwin', broken, [deny], 'fs:/users/me/secrets/x')).toMatchObject({
      outcome: 'deny',
    });
    expect(await decideOn('darwin', broken, [allow], 'fs:/Users/me/proj/x')).toMatchObject({
      outcome: 'ask',
    });
  });
});

describe('an allow never reaches further than the disk would', () => {
  const allow = grant({ actionPattern: 'fs.*', resourcePattern: 'fs:/Users/me/Proj/**', effect: 'allow' });

  it('is the same folder on Windows and on macOS that ignores case', async () => {
    const win = grant({ actionPattern: 'fs.*', resourcePattern: 'fs:/C:/Proj/**', effect: 'allow' });
    expect(await decideOn('win32', undefined, [win], 'fs:/c:/proj/x')).toMatchObject({
      outcome: 'allow',
      via: 'grant',
    });
    expect(await decideOn('darwin', probe('insensitive'), [allow], 'fs:/users/me/proj/x')).toMatchObject({
      outcome: 'allow',
    });
  });

  it('is another folder on a case-sensitive macOS volume', async () => {
    expect(await decideOn('darwin', probe('sensitive'), [allow], 'fs:/Users/me/proj/x')).toMatchObject({
      outcome: 'ask',
    });
    expect(await decideOn('darwin', probe('sensitive'), [allow], 'fs:/Users/me/Proj/x')).toMatchObject({
      outcome: 'allow',
    });
  });

  it('is another folder on Linux', async () => {
    expect(await decideOn('linux', undefined, [allow], 'fs:/Users/me/proj/x')).toMatchObject({
      outcome: 'ask',
    });
  });

  it('does not reach a sibling that only shares a prefix', async () => {
    expect(await decideOn('win32', undefined, [allow], 'fs:/users/me/proj-evil/x')).toMatchObject({
      outcome: 'ask',
    });
    expect(await decideOn('win32', undefined, [allow], 'fs:/users/me/projects/x')).toMatchObject({
      outcome: 'ask',
    });
  });

  it('does not turn a single * into a deeper path', async () => {
    const one = grant({ actionPattern: 'fs.*', resourcePattern: 'fs:/Users/me/Proj/*', effect: 'allow' });
    expect(await decideOn('win32', undefined, [one], 'fs:/users/me/proj/a/b')).toMatchObject({
      outcome: 'ask',
    });
    expect(await decideOn('win32', undefined, [one], 'fs:/users/me/proj/a')).toMatchObject({
      outcome: 'allow',
    });
  });

  it('a deny still beats an allow that matches only because of case', async () => {
    const deny = grant({
      actionPattern: 'fs.*',
      resourcePattern: 'fs:/users/me/proj/private/**',
      effect: 'deny',
    });
    const out = await decideOn('win32', undefined, [allow, deny], 'fs:/Users/Me/PROJ/Private/x');
    expect(out).toMatchObject({ outcome: 'deny', via: 'grant' });
  });
});

describe('what is not a path keeps its exact matching', () => {
  it('a URL path, a command and a search stay case-sensitive on every platform', async () => {
    for (const platform of ['win32', 'darwin', 'linux'] as const) {
      expect(
        await matchOnDisk('http:https://example.com/Docs/**', 'http:https://example.com/docs/x', 'deny', {
          platform,
        }),
        platform,
      ).toBe(false);
      expect(await matchOnDisk('shell:Rm -rf*', 'shell:rm -rf x', 'deny', { platform }), platform).toBe(
        false,
      );
      expect(await matchOnDisk('web:search/Cats', 'web:search/cats', 'deny', { platform }), platform).toBe(
        false,
      );
      expect(await matchOnDisk('notebook:nbk_AbC', 'notebook:nbk_abc', 'deny', { platform }), platform).toBe(
        false,
      );
    }
  });

  it('a site rule still matches a host in any case, as before', async () => {
    expect(
      await matchOnDisk('web:example.com', 'http:https://example.com/a', 'deny', { platform: 'linux' }),
    ).toBe(true);
  });

  it('a rule that already matches never asks the disk', async () => {
    const p = probe('sensitive');
    expect(
      await matchOnDisk('fs:/Users/me/Proj/**', 'fs:/Users/me/Proj/x', 'allow', {
        platform: 'darwin',
        caseProbe: p,
      }),
    ).toBe(true);
    expect(
      await matchOnDisk('fs:/Users/me/Proj/**', 'fs:/Users/me/Other/x', 'deny', {
        platform: 'darwin',
        caseProbe: p,
      }),
    ).toBe(false);
    expect(
      await matchOnDisk('http:https://a.com/**', 'http:https://b.com/x', 'deny', {
        platform: 'darwin',
        caseProbe: p,
      }),
    ).toBe(false);
    expect(p.asked).toEqual([]);
  });

  it('asks the folder the rule is about, only when the spelling alone separates them', async () => {
    const p = probe('insensitive');
    expect(
      await matchOnDisk('fs:/Users/me/Proj/**', 'fs:/users/me/proj/x', 'deny', {
        platform: 'darwin',
        caseProbe: p,
      }),
    ).toBe(true);
    expect(p.asked).toEqual(['/Users/me/Proj']);
  });

  it('Windows is never probed', async () => {
    const p = probe('sensitive');
    expect(
      await matchOnDisk('fs:/C:/Proj/**', 'fs:/c:/proj/x', 'allow', { platform: 'win32', caseProbe: p }),
    ).toBe(true);
    expect(p.asked).toEqual([]);
  });
});

describe('the folder a rule is about', () => {
  it.each([
    ['fs:/Users/me/Secrets/**', '/Users/me/Secrets'],
    ['fs:/Users/me/Secrets/*', '/Users/me/Secrets'],
    ['fs:/Users/me/Sec*', '/Users/me'],
    ['fs:/Users/me/notes.md', '/Users/me'],
    ['fs:/**', '/'],
    ['fs:/C:/Secrets/**', '/C:/Secrets'],
  ])('%s is about %s', (pattern, folder) => {
    expect(anchorOf(pattern)).toBe(folder);
  });
});

describe('Cedar compares a path the way the disk does', () => {
  const POLICIES: CedarPolicySet['files'] = {
    'custom.cedar': `
@id("custom.secrets")
forbid (principal, action, resource)
when { resource.scheme == "fs" && resource.path like "/C:/Secrets/*" };

@id("custom.exact-name")
forbid (principal, action, resource)
when { resource.scheme == "fs" && resource.path == "/C:/Work/Ledger.xlsx" };

@id("custom.accent")
forbid (principal, action, resource)
when { resource.scheme == "fs" && resource.path like "/Users/me/${NFC}/*" };

@id("custom.url")
forbid (principal, action, resource)
when { resource.scheme == "http" && resource.path like "/Admin/*" };

@id("custom.finance")
@escalate("critical")
permit (principal, action, resource)
when { resource.scheme == "fs" && resource.path like "/C:/Finance/*" };
`,
  };
  const call = (resource: string, action = 'fs.read') => ({
    principal: 'agent:default',
    action,
    resource,
    outsideRoot: false,
  });

  const load = (platform: NodeJS.Platform, caseProbe?: CaseProbe, files = POLICIES) =>
    CedarPolicy.load({ files, preset: 'balanced', platform, ...(caseProbe && { caseProbe }) });

  it('forbids a mixed-case rule against a lower-case path on Windows', async () => {
    const p = await load('win32');
    expect(await p.forbids(call('fs:/c:/secrets/x'))).toMatchObject({
      forbidden: true,
      policyId: 'custom.secrets',
    });
    expect(await p.forbids(call('fs:/C:/SECRETS/x'))).toMatchObject({ forbidden: true });
    expect(await p.forbids(call('fs:/c:/work/ledger.xlsx'))).toMatchObject({
      forbidden: true,
      policyId: 'custom.exact-name',
    });
    expect(await p.forbids(call('fs:/c:/secrets-old/x'))).toEqual({ forbidden: false });
  });

  it('forbids the same on macOS, including the decomposed form', async () => {
    const p = await load('darwin');
    expect(await p.forbids(call('fs:/users/me/CAFE\u0301/x'))).toMatchObject({
      forbidden: true,
      policyId: 'custom.accent',
    });
    expect(await p.forbids(call(`fs:/Users/me/${NFD}/x`))).toMatchObject({ forbidden: true });
  });

  it('keeps the shipped protections against a path in other capitals', async () => {
    const base = {
      'base.cedar': await readFile(join(__dirname, '../../../../config/policies/base.cedar'), 'utf8'),
    };
    const win = await CedarPolicy.load({ files: base, preset: 'balanced', platform: 'win32' });
    for (const path of [
      'fs:/C:/proj/.GIT/config',
      'fs:/C:/proj/.Env',
      'fs:/C:/proj/.ENV.local',
      'fs:/C:/keys/server.PEM',
      'fs:/C:/Ancile/Data/Memory/a.md',
    ]) {
      expect(await win.forbids(call(path, 'fs.write')), path).toMatchObject({
        forbidden: true,
        policyId: 'base.protect-internals',
      });
    }
    expect(await win.forbids(call('fs:/C:/proj/notes/a.md', 'fs.write'))).toEqual({ forbidden: false });
  });

  it('is exact on Linux', async () => {
    const p = await load('linux');
    expect(await p.forbids(call('fs:/C:/Secrets/x'))).toMatchObject({ forbidden: true });
    expect(await p.forbids(call('fs:/c:/secrets/x'))).toEqual({ forbidden: false });
    expect(await p.forbids(call(`fs:/Users/me/${NFD}/x`))).toEqual({ forbidden: false });
  });

  it('is caught on a Linux mount that ignores case once the probe says so', async () => {
    const p = await load('linux', probe('insensitive'));
    expect(await p.forbids(call('fs:/c:/secrets/x'))).toMatchObject({ forbidden: true });
  });

  it('on a case-sensitive macOS volume only the Unicode form counts', async () => {
    const p = await load('darwin', probe('sensitive'));
    expect(await p.forbids(call('fs:/c:/secrets/x'))).toEqual({ forbidden: false });
    expect(await p.forbids(call(`fs:/Users/me/${NFD}/x`))).toMatchObject({ forbidden: true });
  });

  it('fails closed when the volume cannot be checked', async () => {
    for (const platform of ['darwin', 'linux'] as const) {
      const p = await load(platform, probe('unknown'));
      expect(await p.forbids(call('fs:/c:/secrets/x')), platform).toMatchObject({ forbidden: true });
    }
    const broken = await load('darwin', async () => {
      throw new Error('gone');
    });
    expect(await broken.forbids(call('fs:/c:/secrets/x'))).toMatchObject({ forbidden: true });
  });

  it('leaves a URL path alone: it is case-sensitive on every platform', async () => {
    for (const platform of ['win32', 'darwin', 'linux'] as const) {
      const p = await load(platform);
      expect(await p.forbids(call('http:https://example.com/Admin/x', 'http.get')), platform).toMatchObject({
        forbidden: true,
        policyId: 'custom.url',
      });
      expect(await p.forbids(call('http:https://example.com/admin/x', 'http.get')), platform).toEqual({
        forbidden: false,
      });
    }
  });

  it('raises the tier for a path in other capitals', async () => {
    const win = await load('win32');
    expect(await win.escalation(call('fs:/c:/finance/q3.xlsx', 'fs.write'))).toBe('critical');
    expect(await win.escalation(call('fs:/C:/Finance/q3.xlsx', 'fs.write'))).toBe('critical');
    expect(await win.escalation(call('fs:/c:/other/q3.xlsx', 'fs.write'))).toBeNull();
    const linux = await load('linux');
    expect(await linux.escalation(call('fs:/c:/finance/q3.xlsx', 'fs.write'))).toBeNull();
  });

  it('through the layered evaluator the real policies load with a platform', async () => {
    const e = await loadCedarEvaluator({ files: POLICIES, preset: 'balanced', platform: 'win32' });
    expect(await e.forbids(call('fs:/c:/secrets/x'))).toMatchObject({ forbidden: true });
  });

  it('does not ask the disk when nothing forbids the path', async () => {
    const p = probe('insensitive');
    const e = await load('darwin', p);
    expect(await e.forbids(call('fs:/Users/me/notes/a.md'))).toEqual({ forbidden: false });
    expect(await e.forbids(call('fs:/C:/Secrets/x'))).toMatchObject({ forbidden: true });
    expect(p.asked).toEqual([]);
  });
});

describe('on this machine', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ancile-pt3b-'));
  beforeAll(() => {
    mkdirSync(join(dir, 'Secrets'));
    writeFileSync(join(dir, 'Secrets', 'Note.txt'), 'x');
    forgetCaseModes();
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it('a deny catches a case variant exactly when this disk treats it as the same file', async () => {
    const slash = (p: string) => p.replace(/\\/g, '/');
    const real = join(dir, 'Secrets', 'Note.txt');
    const swapped = join(dir, 'sECRETS', 'nOTE.TXT');
    const same = existsSync(swapped) && existsSync(real);
    const rule = `fs:/${slash(join(dir, 'Secrets')).replace(/^\//, '')}/**`;
    const path = `fs:/${slash(swapped).replace(/^\//, '')}`;
    expect(await matchOnDisk(rule, path, 'deny')).toBe(same);
    expect(await matchOnDisk(rule, path, 'allow')).toBe(same);
  });
});
