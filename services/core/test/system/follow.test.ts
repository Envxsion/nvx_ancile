/**
 * Follow a checkout (BA1): the setting the desktop shell reads at its next start. A folder is accepted only
 * when it is a git checkout of nvx_ancile, the setting is the paired browser's alone, it is written whole and
 * never half, what the shell reported comes back as it was said, and the words match the shell's own
 * (apps/desktop/src-tauri/src/follow.rs), which checks the same things again.
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  FOLLOW_CONFIG_FILE,
  FOLLOW_REFUSALS,
  FOLLOW_ROOT_NAME,
  FOLLOW_STATUS_FILE,
  FollowConfig,
  type FollowRefusal,
  type FollowStatus,
  followLine,
} from '@nvx/contracts';
import { Hono } from 'hono';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AppEnv } from '../../src/app';
import { accessFor } from '../../src/http/localAuth';
import { errorHandler } from '../../src/obs/errors';
import {
  checkCheckout,
  followRoutes,
  isFullPath,
  readFollowConfig,
  readFollowStatus,
} from '../../src/system/follow';

let work: string;
let data: string;
beforeEach(() => {
  work = mkdtempSync(join(tmpdir(), 'ancile-follow-'));
  data = join(work, 'data');
  mkdirSync(data, { recursive: true });
});
afterEach(() => rmSync(work, { recursive: true, force: true }));

/** A folder that is a checkout of nvx_ancile: the marker, Core beside it, and a .git. */
function checkout(name = 'nvx_ancile'): string {
  const root = join(work, name);
  mkdirSync(join(root, 'services', 'core'), { recursive: true });
  mkdirSync(join(root, '.git'), { recursive: true });
  writeFileSync(join(root, 'package.json'), JSON.stringify({ name: FOLLOW_ROOT_NAME }));
  writeFileSync(join(root, 'services', 'core', 'package.json'), JSON.stringify({ name: '@nvx/ancile-core' }));
  return root;
}

function app(desktop = true) {
  const a = new Hono<AppEnv>();
  a.route('/', followRoutes({ dataDir: data, desktop }));
  a.onError(errorHandler);
  return a;
}
type Failure = { error: { code: string; title: string; hint: string; context: { reason: string } } };
const read = async <T>(res: Response): Promise<T> => (await res.json()) as T;
const put = (a: Hono<AppEnv>, body: unknown) =>
  a.request('/system/desktop/follow', {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });

describe('is this folder a checkout of nvx_ancile', () => {
  it('accepts a real one, with spaces around it from a paste', async () => {
    const root = checkout();
    expect(await checkCheckout(root)).toEqual({ ok: true, root });
    expect(await checkCheckout(`  ${root}  `)).toEqual({ ok: true, root });
  });

  it('refuses what is not a full path, and a path that climbs with ..', async () => {
    const root = checkout();
    expect(await checkCheckout('')).toEqual({ ok: false, reason: 'empty' });
    expect(await checkCheckout('   ')).toEqual({ ok: false, reason: 'empty' });
    expect(await checkCheckout('nvx_ancile')).toEqual({ ok: false, reason: 'not_absolute' });
    // join() would tidy the .. away, so the path is written out as a person would paste it.
    expect(await checkCheckout(`${root}/services/..`)).toEqual({ ok: false, reason: 'not_absolute' });
    expect(await checkCheckout(`${root}/services/../`)).toEqual({ ok: false, reason: 'not_absolute' });
    expect(await checkCheckout(`${root}\\services\\..\\`)).toEqual({ ok: false, reason: 'not_absolute' });
  });

  it('knows a full path the way the shell does, whatever the system', () => {
    // Node calls a rooted path with no drive absolute on Windows; the shell does not, so neither does this.
    expect(isFullPath('C:\\work\\x', 'win32')).toBe(true);
    expect(isFullPath('C:/work/x', 'win32')).toBe(true);
    expect(isFullPath('\\\\server\\share\\x', 'win32')).toBe(true);
    expect(isFullPath('\\work\\x', 'win32')).toBe(false);
    expect(isFullPath('C:x', 'win32')).toBe(false);
    expect(isFullPath('/work/x', 'linux')).toBe(true);
    expect(isFullPath('work/x', 'linux')).toBe(false);
  });

  it('refuses a folder that is not there and a path that is a file', async () => {
    const root = checkout();
    expect(await checkCheckout(join(work, 'nope'))).toEqual({ ok: false, reason: 'missing' });
    expect(await checkCheckout(join(root, 'package.json'))).toEqual({ ok: false, reason: 'not_a_folder' });
  });

  it('wants the marker: the root package.json named nvx-ancile, and Core beside it', async () => {
    const other = join(work, 'other');
    mkdirSync(other);
    writeFileSync(join(other, 'package.json'), JSON.stringify({ name: 'some-other-app' }));
    expect(await checkCheckout(other)).toEqual({ ok: false, reason: 'not_nvx_ancile' });
    const damaged = checkout('damaged');
    writeFileSync(join(damaged, 'package.json'), '{ not json');
    expect(await checkCheckout(damaged)).toEqual({ ok: false, reason: 'not_nvx_ancile' });
    const noCore = checkout('nocore');
    rmSync(join(noCore, 'services'), { recursive: true });
    expect(await checkCheckout(noCore)).toEqual({ ok: false, reason: 'not_nvx_ancile' });
  });

  it('wants git, a folder or the file a worktree has', async () => {
    const root = checkout();
    rmSync(join(root, '.git'), { recursive: true });
    expect(await checkCheckout(root)).toEqual({ ok: false, reason: 'not_git' });
    writeFileSync(join(root, '.git'), 'gitdir: ../elsewhere');
    expect(await checkCheckout(root)).toMatchObject({ ok: true });
  });
});

describe('saving the setting', () => {
  it('writes the file the shell reads, whole, and answers with the new state', async () => {
    const root = checkout();
    const res = await put(app(), { enabled: true, path: root });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ enabled: true, path: root, status: null });
    const onDisk = JSON.parse(readFileSync(join(data, FOLLOW_CONFIG_FILE), 'utf8'));
    expect(FollowConfig.parse(onDisk)).toEqual({ enabled: true, path: root });
    expect(await readFollowConfig(data)).toEqual({ enabled: true, path: root });
  });

  it('keeps the folder when it is turned off, so turning it on again needs no typing', async () => {
    const root = checkout();
    await put(app(), { enabled: true, path: root });
    const off = await put(app(), { enabled: false });
    expect(await off.json()).toMatchObject({ enabled: false, path: root });
    const on = await put(app(), { enabled: true });
    expect(await on.json()).toMatchObject({ enabled: true, path: root });
  });

  it('refuses to turn it on with no folder or one that is not a checkout, and says why', async () => {
    const none = await put(app(), { enabled: true });
    expect(none.status).toBe(422);
    expect((await read<Failure>(none)).error).toMatchObject({
      code: 'desktop.follow_folder_refused',
      title: FOLLOW_REFUSALS.empty.title,
      hint: FOLLOW_REFUSALS.empty.hint,
      context: { reason: 'empty' },
    });
    const wrong = await put(app(), { enabled: true, path: work });
    expect((await read<Failure>(wrong)).error.context.reason).toBe('not_nvx_ancile');
    // Nothing was written by either.
    expect(await readFollowConfig(data)).toEqual({ enabled: false, path: '' });
  });

  it('never keeps a folder that is not a checkout, even with the setting off', async () => {
    const res = await put(app(), { enabled: false, path: join(work, 'nope') });
    expect(res.status).toBe(422);
    expect(await readFollowConfig(data)).toEqual({ enabled: false, path: '' });
  });

  it('lets a folder be cleared while the setting is off', async () => {
    const root = checkout();
    await put(app(), { enabled: true, path: root });
    await put(app(), { enabled: false });
    const res = await put(app(), { path: '' });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ enabled: false, path: '' });
    // Clearing it while on is a refusal: following needs somewhere to follow.
    await put(app(), { enabled: true, path: root });
    expect((await put(app(), { path: '' })).status).toBe(422);
  });

  it('is only for the desktop app', async () => {
    const res = await put(app(false), { enabled: false });
    expect(res.status).toBe(422);
    expect((await read<Failure>(res)).error.code).toBe('desktop.follow_unavailable');
  });

  it('refuses an empty change and a field it does not know', async () => {
    expect((await put(app(), {})).status).toBe(400);
    expect((await put(app(), { enabled: true, extra: 1 })).status).toBe(400);
    expect((await put(app(), { enabled: 'yes' })).status).toBe(400);
  });
});

describe('what the shell said', () => {
  const status = {
    mode: 'following',
    path: '/work/nvx_ancile',
    branch: 'integrate-1125b',
    hash: '703f9209',
    steps: [{ name: 'the Cockpit', state: 'built', seconds: 41 }],
    problem: null,
    at: 1_790_000_000,
  };

  it('comes back as it was written, and gives the version line', async () => {
    writeFileSync(join(data, FOLLOW_STATUS_FILE), JSON.stringify(status));
    const res = await app().request('/system/desktop/follow');
    const state = await read<{ status: FollowStatus }>(res);
    expect(state.status).toEqual(status);
    expect(followLine(state.status)).toBe('following integrate-1125b at 703f9209');
  });

  it('is nothing before the shell has said, and when its file is damaged', async () => {
    expect(await readFollowStatus(data)).toBeNull();
    writeFileSync(join(data, FOLLOW_STATUS_FILE), '{ half');
    expect(await readFollowStatus(data)).toBeNull();
    writeFileSync(join(data, FOLLOW_STATUS_FILE), JSON.stringify({ mode: 'sideways' }));
    expect(await readFollowStatus(data)).toBeNull();
  });

  it('keeps reading a status that gained a field the Cockpit does not know yet', async () => {
    writeFileSync(join(data, FOLLOW_STATUS_FILE), JSON.stringify({ ...status, built_with: 'later' }));
    expect(await readFollowStatus(data)).toMatchObject({ branch: 'integrate-1125b' });
  });

  it('says "following" only while the checkout is what runs', () => {
    expect(followLine({ mode: 'following', branch: 'main', hash: 'abcdef12' })).toBe(
      'following main at abcdef12',
    );
    for (const mode of ['off', 'fallback', 'refused'] as const)
      expect(followLine({ mode, branch: 'main', hash: 'abcdef12' })).toBeNull();
    expect(followLine(null)).toBeNull();
    expect(followLine({ mode: 'following', branch: null, hash: null })).toBeNull();
  });
});

describe('who may change it', () => {
  it('is the paired browser alone: a script with the install key may read it but never set it', () => {
    // It decides what code runs, and what build scripts run, at the next start.
    expect(accessFor('PUT', '/api/v1/system/desktop/follow')).toBe('session');
    expect(accessFor('PUT', '/system/desktop/follow')).toBe('session');
    expect(accessFor('GET', '/api/v1/system/desktop/follow')).toBe('any');
  });
});

describe('the shell and Core agree', () => {
  const rust = readFileSync(
    join(__dirname, '..', '..', '..', '..', 'apps', 'desktop', 'src-tauri', 'src', 'follow.rs'),
    'utf8',
  );

  it('on the marker and the two files', () => {
    expect(rust).toContain(`pub const ROOT_NAME: &str = "${FOLLOW_ROOT_NAME}";`);
    expect(rust).toContain(`pub const CONFIG_FILE: &str = "${FOLLOW_CONFIG_FILE}";`);
    expect(rust).toContain(`pub const STATUS_FILE: &str = "${FOLLOW_STATUS_FILE}";`);
    expect(rust).toContain('const CORE_NAME: &str = "@nvx/ancile-core";');
  });

  it('on the words for every refusal', () => {
    for (const reason of Object.keys(FOLLOW_REFUSALS) as FollowRefusal[]) {
      expect(rust, reason).toContain(`"${FOLLOW_REFUSALS[reason].title}"`);
      expect(rust, reason).toContain(`"${FOLLOW_REFUSALS[reason].hint}"`);
    }
  });

  it('on the status the shell writes', () => {
    for (const field of ['mode', 'path', 'branch', 'hash', 'steps', 'problem', 'at'])
      expect(rust).toContain(`pub ${field}:`);
    for (const mode of ['Off', 'Following', 'Fallback', 'Refused']) expect(rust).toContain(`    ${mode},`);
  });
});
