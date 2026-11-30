/**
 * ------------------------------------------------------------------
 *  Title    |  A private lookup that cannot tell counts as private
 *  Ref      |  docs/privacy.md
 *  ID       |  core/test
 * ------------------------------------------------------------------
 *  Purpose  |  Places that asked "is this notebook or thread private?"
 *           |  and read a failed lookup as "no" now read it as "yes":
 *           |  the reach tier, the autonomy tier shown and used by
 *           |  memory, the Recently deleted marks, the chat turn's
 *           |  routing, retrieval's "embed here", a thread's task
 *           |  state going to the cloud, and a repository's privacy.
 *  How      |  Each lookup is made to throw and the answer is read.
 * ------------------------------------------------------------------
 */

import type { EffectiveScope } from '@nvx/contracts';
import { Hono } from 'hono';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { sourceAccess } from '../../src/conductor/source-access';
import type { RouteOptions } from '../../src/gateway/registry';
import { autonomyRoutes } from '../../src/permissions/autonomy-routes';
import { keepsLocalOrUnsure, privateOrUnsure } from '../../src/privacy/helper-scope';
import { DEFAULT_SCOPE } from '../../src/scopes/resolve';
import { repoIsPrivate } from '../../src/wiring/rp1bc';
import { reachTier } from '../../src/wiring/rp2b';
import { fakeModel } from '../gateway/fake-provider';
import { type Harness, harness } from '../support/harness';
import { build, WS } from '../trash/fakes';

const down = async (): Promise<never> => {
  throw new Error('the store is down');
};
/** An autonomy stand-in that records the `private` it was told. */
const tierSpy = (seen: boolean[]) => (a: { private: boolean }) => {
  seen.push(a.private);
  return { tier: 'manual' };
};
const BROKEN = { effective: down as unknown as () => Promise<EffectiveScope> };
const scopeOf = (over: Partial<EffectiveScope> = {}): EffectiveScope =>
  ({ private: false, scope: DEFAULT_SCOPE, ...over }) as never;

describe('keepsLocalOrUnsure and privateOrUnsure (task state to the cloud, memory tier, autonomy tier)', () => {
  const ref = { threadId: 'thr_1', notebookId: 'nbk_1' };
  it('say yes when the lookup throws, when there is no reader, and when there is nothing to ask about', async () => {
    expect(await keepsLocalOrUnsure(BROKEN, ref)).toBe(true);
    expect(await keepsLocalOrUnsure(undefined, ref)).toBe(true);
    expect(await keepsLocalOrUnsure({ effective: async () => scopeOf() }, {})).toBe(true);
    expect(await privateOrUnsure(BROKEN)(ref)).toBe(true);
  });
  it('still answer no for a scope that was read and is open', async () => {
    const open = { effective: async () => scopeOf() };
    expect(await keepsLocalOrUnsure(open, ref)).toBe(false);
    expect(await privateOrUnsure(open)(ref)).toBe(false);
  });
});

describe('the reach tier (wiring/rp2b.ts)', () => {
  const tierWith = (isPrivate: () => Promise<boolean>) => {
    const seen: boolean[] = [];
    const tier = reachTier({
      autonomy: { for: tierSpy(seen) } as never,
      scopeStore: { isPrivate } as never,
    });
    return { tier, seen };
  };
  it('counts a notebook whose privacy cannot be read as private', async () => {
    const t = tierWith(down);
    await t.tier({ notebookId: 'nbk_1' });
    expect(t.seen).toEqual([true]);
  });
  it('is not private for a notebook read as open, or with no notebook', async () => {
    const t = tierWith(async () => false);
    await t.tier({ notebookId: 'nbk_1' });
    await t.tier({ threadId: 'thr_1' });
    expect(t.seen).toEqual([false, false]);
  });
});

describe('GET /permissions/autonomy', () => {
  const ask = async (privateOf: () => Promise<boolean>, notebookOf?: () => Promise<string | null>) => {
    const seen: boolean[] = [];
    const app = new Hono();
    app.route(
      '/',
      autonomyRoutes({
        autonomy: { for: tierSpy(seen) } as never,
        review: {} as never,
        privateOf,
        ...(notebookOf && { notebookOf }),
        recentDecisions: async () => [],
      }) as unknown as Hono,
    );
    const res = await app.request('/permissions/autonomy?thread_id=thr_1');
    return { body: (await res.json()) as { private: boolean }, seen };
  };
  it('shows the private tier when the lookup throws', async () => {
    const r = await ask(down);
    expect(r.body.private).toBe(true);
    expect(r.seen).toEqual([true]);
  });
  it('shows the private tier when the thread’s notebook cannot be found and the lookup throws', async () => {
    const r = await ask(down, down);
    expect(r.body.private).toBe(true);
  });
});

describe('Recently deleted marks', () => {
  const list = async (setup: (t: ReturnType<typeof build>) => Promise<void>) => {
    const t = build();
    await t.settings.set('trash.since', '2026-01-01T00:00:00.000Z');
    await setup(t);
    return (await t.svc.list()).items;
  };
  it('marks a deleted thread whose limits cannot be read as private', async () => {
    const items = await list(async (t) => {
      await t.threads.createThread({ id: 'thr_1', workspace_id: WS, title: 'First' });
      await t.threads.setFields(WS, 'thr_1', { deleted_at: '2026-10-05T00:00:00.000Z' });
      t.scopes.threadNotebook = down;
    });
    expect(items.find((i) => i.id === 'thr_1')).toMatchObject({ kind: 'thread', private: true });
  });
  it('marks a deleted source whose notebook’s privacy cannot be read as private', async () => {
    const items = await list(async (t) => {
      t.kn.addDeleted({ id: 'src_1', links: [{ notebook_id: 'nbk_1', context_level: 'full' }] });
      t.scopes.isPrivate = down;
    });
    expect(items.find((i) => i.id === 'src_1')).toMatchObject({ kind: 'source', private: true });
  });
});

describe('what a source tool embeds here', () => {
  it('embeds the query on this computer when the thread’s scope cannot be read', async () => {
    const access = await sourceAccess({ scopes: BROKEN })({ notebookId: 'nbk_1', threadId: 'thr_1' });
    expect(access.localOnly).toBe(true);
  });
});

describe('a repository’s privacy', () => {
  it('is private when asking the privacy policy throws', async () => {
    const repos = { linksOf: () => ({ notebooks: ['nbk_1'], threads: [] }) };
    const ask = repoIsPrivate(repos, { allows: down });
    expect(await ask('repo_1')).toBe(true);
  });
});

describe('the chat turn’s routing', () => {
  let h: Harness;
  afterEach(async () => h?.close());
  it('asks for models on this computer only when the thread’s scope cannot be read', async () => {
    h = await harness({ models: [fakeModel('a', 'say:hi')], offline: false, scopes: BROKEN });
    const route = vi.spyOn(h.registry, 'route');
    const t = await h.newThread();
    const sent = await h.send(t, 'hello');
    await h.settle(sent.run_id);
    // The call that picks the answering model is the interactive one (the others only look at the first pick).
    const asked = route.mock.calls.map((c) => c[2] as RouteOptions | undefined).filter((o) => o?.interactive);
    expect(asked.length).toBeGreaterThan(0);
    expect(asked.every((o) => o?.local === true)).toBe(true);
  });
});
