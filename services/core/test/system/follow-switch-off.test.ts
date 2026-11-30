/**
 * Follow a checkout (BA1): the switch can be turned off after the saved folder has gone.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FOLLOW_ROOT_NAME } from '@nvx/contracts';
import { Hono } from 'hono';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AppEnv } from '../../src/app';
import { errorHandler } from '../../src/obs/errors';
import { followRoutes, readFollowConfig } from '../../src/system/follow';

let work: string;
let data: string;
beforeEach(() => {
  work = mkdtempSync(join(tmpdir(), 'ancile-follow-'));
  data = join(work, 'data');
  mkdirSync(data, { recursive: true });
});
afterEach(() => rmSync(work, { recursive: true, force: true }));

function checkout(): string {
  const root = join(work, 'nvx_ancile');
  mkdirSync(join(root, 'services', 'core'), { recursive: true });
  mkdirSync(join(root, '.git'), { recursive: true });
  writeFileSync(join(root, 'package.json'), JSON.stringify({ name: FOLLOW_ROOT_NAME }));
  writeFileSync(join(root, 'services', 'core', 'package.json'), JSON.stringify({ name: '@nvx/ancile-core' }));
  return root;
}

function app() {
  const a = new Hono<AppEnv>();
  a.route('/', followRoutes({ dataDir: data, desktop: true }));
  a.onError(errorHandler);
  return a;
}
const put = (body: unknown) =>
  app().request('/system/desktop/follow', {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });

describe('turning Follow a checkout off', () => {
  it('works after the followed folder was moved or deleted (the switch sends { enabled: false })', async () => {
    const root = checkout();
    expect((await put({ enabled: true, path: root })).status).toBe(200);
    // The checkout is moved, deleted, or on a drive that is no longer connected.
    rmSync(root, { recursive: true, force: true });
    // apps/cockpit/src/desktop: the switch saves { enabled: false } and nothing else.
    const off = await put({ enabled: false });
    expect(off.status).toBe(200);
    expect((await readFollowConfig(data)).enabled).toBe(false);
  });
});
