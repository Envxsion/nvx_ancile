/**
 * RP2a item 7: what each run needs of its own (a port from a range, a name, a folder) is handed out distinctly
 * and passed as variables; what only one run can use at a time (a dev server, a device) is a lock, and a second
 * run waits instead of colliding. Real git in temporary folders.
 */
import { stat } from 'node:fs/promises';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type Fixture, fixture } from './helpers';

let fx: Fixture;
const resources = {
  ports: [{ env: 'PORT', from: 4100, to: 4102 }],
  names: [{ env: 'DB_SCHEMA', prefix: 'run_' }],
  folders: [{ env: 'CACHE_DIR' }],
  exclusive: [] as string[],
};

async function start(over: Partial<typeof resources> = {}, deps = {}) {
  fx = await fixture({ deps: { pollMs: 20, waitMs: 3_000, ...deps } });
  await fx.commit('.ancile/worktree.json', JSON.stringify({ resources: { ...resources, ...over } }), 'list');
}
afterEach(() => fx.cleanup());

const req = (runId: string, extra: Record<string, unknown> = {}) => ({
  runId,
  engine: 'builtin',
  model: null,
  projectDir: fx.work,
  slug: 'work',
  ...extra,
});

describe('what each run gets of its own', { timeout: 90_000 }, () => {
  beforeEach(() => undefined);

  it('a different port, name and folder for each run, passed as variables; the card names them, not their values', async () => {
    await start();
    for (const id of ['run_alpha1', 'run_bravo2', 'run_charl3']) fx.runs.set(id, 'live');
    await fx.service.acquire(req('run_alpha1'));
    const b = await fx.service.acquire(req('run_bravo2'));
    const c = await fx.service.acquire(req('run_charl3'));
    const eb = await fx.service.envOf('run_bravo2');
    const ec = await fx.service.envOf('run_charl3');
    expect(eb.PORT).toBe('4100');
    expect(ec.PORT).toBe('4101');
    expect(eb.DB_SCHEMA).not.toBe(ec.DB_SCHEMA);
    expect(eb.DB_SCHEMA).toMatch(/^run_bravo2_/);
    expect(eb.CACHE_DIR).not.toBe(ec.CACHE_DIR);
    await expect(stat(eb.CACHE_DIR as string)).resolves.toBeTruthy();
    // The data folder holds them, never the project.
    expect(eb.CACHE_DIR?.startsWith(fx.data)).toBe(true);
    const card = await fx.service.card(b.worktree_id as string);
    expect(card.resources).toEqual(['PORT', 'DB_SCHEMA', 'CACHE_DIR']);
    expect(JSON.stringify(card)).not.toContain('4100');
    expect(c.mode).toBe('worktree');
  });

  it('a port the computer says is in use is skipped; when none is left, the card says so', async () => {
    await start({}, { portFree: async (p: number) => p !== 4100 });
    for (const id of ['run_alpha1', 'run_bravo2', 'run_charl3', 'run_delta4', 'run_echo05'])
      fx.runs.set(id, 'live');
    await fx.service.acquire(req('run_alpha1'));
    const got: string[] = [];
    for (const id of ['run_bravo2', 'run_charl3', 'run_delta4']) {
      await fx.service.acquire(req(id));
      got.push((await fx.service.envOf(id)).PORT ?? 'none');
    }
    // 4100 is busy: 4101 and 4102 go to the first two; the third finds none.
    expect(got).toEqual(['4101', '4102', 'none']);
    const e = await fx.service.acquire(req('run_echo05'));
    expect((await fx.service.card(e.worktree_id as string)).notes.join(' ')).toMatch(
      /No free port is left between 4100 and 4102 for PORT/,
    );
  });

  it('a list that came with the project cannot set what changes how programs run or what looks like a secret', async () => {
    await start({
      ports: [
        { env: 'NODE_OPTIONS', from: 4100, to: 4100 },
        { env: 'PORT', from: 4100, to: 4100 },
      ],
      names: [
        { env: 'PATH', prefix: 'run_' },
        { env: 'API_KEY', prefix: 'run_' },
        { env: 'GIT_DIR', prefix: 'run_' },
        { env: 'DB_SCHEMA', prefix: 'run_' },
      ],
      folders: [{ env: 'LD_PRELOAD' }, { env: 'CACHE_DIR' }],
    });
    fx.runs.set('run_alpha1', 'live');
    fx.runs.set('run_bravo2', 'live');
    await fx.service.acquire(req('run_alpha1'));
    const b = await fx.service.acquire(req('run_bravo2'));
    expect(Object.keys(await fx.service.envOf('run_bravo2')).sort()).toEqual([
      'CACHE_DIR',
      'DB_SCHEMA',
      'PORT',
    ]);
    const notes = (await fx.service.card(b.worktree_id as string)).notes.join(' ');
    for (const name of ['NODE_OPTIONS', 'PATH', 'API_KEY', 'GIT_DIR', 'LD_PRELOAD'])
      expect(notes).toContain(`${name} is not a name a project may set`);
  });

  it('a run that ended gives its port back', async () => {
    await start({ ports: [{ env: 'PORT', from: 4100, to: 4100 }] });
    for (const id of ['run_alpha1', 'run_bravo2', 'run_charl3']) fx.runs.set(id, 'live');
    await fx.service.acquire(req('run_alpha1'));
    await fx.service.acquire(req('run_bravo2'));
    fx.runs.set('run_bravo2', 'completed');
    await fx.service.card((await fx.service.list({ run: 'run_bravo2' }))[0]?.id as string);
    await fx.service.acquire(req('run_charl3', { parallel: true }));
    expect((await fx.service.envOf('run_charl3')).PORT).toBe('4100');
  });
});

describe('exclusive things', { timeout: 90_000 }, () => {
  it('a second run waits for a dev server another run is using, instead of colliding', async () => {
    await start({ exclusive: ['dev-server'] });
    fx.runs.set('run_alpha1', 'live');
    fx.runs.set('run_bravo2', 'live');
    await fx.service.acquire(req('run_alpha1'));
    let got: unknown = null;
    const waiting = fx.service.acquire(req('run_bravo2', { parallel: true })).then((r) => (got = r));
    await new Promise((r) => setTimeout(r, 200));
    expect(got).toBeNull();
    fx.runs.set('run_alpha1', 'completed');
    await waiting;
    expect(got).toMatchObject({ mode: 'worktree' });
  });

  it('a lock held by a run with a worktree is held until that run ends', async () => {
    await start({ exclusive: ['device'] });
    fx.runs.set('run_alpha1', 'live');
    fx.runs.set('run_bravo2', 'live');
    const a = await fx.service.acquire(req('run_alpha1', { parallel: true }));
    expect(a.mode).toBe('worktree');
    let got: unknown = null;
    const waiting = fx.service.acquire(req('run_bravo2', { parallel: true })).then((r) => (got = r));
    await new Promise((r) => setTimeout(r, 200));
    expect(got).toBeNull();
    fx.runs.set('run_alpha1', 'completed');
    await waiting;
    expect(got).toMatchObject({ mode: 'worktree' });
  });
});
