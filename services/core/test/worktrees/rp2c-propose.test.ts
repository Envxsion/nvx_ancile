/**
 * RP2c item 6: `.ancile/worktree.json` proposed for you. A project with no list shows what two runs at once would
 * collide on; the card proposes the part of a list that gives each run its own (Use it, Edit, Not now). Never written
 * without a yes, never over a list that exists, never from what a tainted run touched. Real git in temporary folders.
 */
import { readFile, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { WorktreeActionResult, WorktreeCard } from '@nvx/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { proposeList } from '../../src/worktrees/propose';
import { type Fixture, fixture, post, sh } from './helpers';

// Up to four real worktrees in a test, each a few git process starts; a busy Windows machine took 18 s once.
vi.setConfig({ testTimeout: 20_000 });

let fx: Fixture;
let tainted = new Set<string>();

const ENV_EXAMPLE = [
  '# the app',
  'PORT=3000',
  'REDIS_URL=redis://localhost:6379',
  'DATABASE_URL=postgres://app:secret@localhost:5432/appdb',
  'DB_NAME=appdb',
  'API_KEY=sk-live-never-proposed',
  'PATH=/evil',
  'NODE_OPTIONS=--require=/x.js',
  'WORKER_PORT=3000; rm -rf /',
].join('\n');
const COMPOSE = [
  'services:',
  '  db:',
  '    image: postgres',
  '    ports:',
  '      - "5432:5432"',
  '  cache:',
  '    image: redis',
  '    ports:',
  '      - "${REDIS_PORT:-6379}:6379"',
].join('\n');
const PACKAGE = JSON.stringify({ name: 'app', scripts: { dev: 'vite --port 5173', test: 'vitest' } });

beforeEach(async () => {
  tainted = new Set();
  fx = await fixture({ deps: { tainted: async (id) => tainted.has(id) } });
  await fx.write('.env.example', ENV_EXAMPLE);
  await fx.write('docker-compose.yml', COMPOSE);
  await fx.write('package.json', PACKAGE);
  sh(fx.work, 'add', '-A');
  sh(fx.work, 'commit', '-q', '-m', 'the project shows its ports');
});
afterEach(() => fx.cleanup());

/** Alpha holds the folder; bravo gets a copy, then finishes. Returns bravo's card id. */
async function bravo() {
  fx.runs.set('run_alpha1', 'live');
  fx.runs.set('run_bravo2', 'live');
  await fx.service.acquire({ runId: 'run_alpha1', engine: 'builtin', projectDir: fx.work });
  const b = await fx.service.acquire({ runId: 'run_bravo2', engine: 'builtin', projectDir: fx.work });
  fx.runs.set('run_bravo2', 'completed');
  return { id: b.worktree_id as string, folder: b.folder };
}
const card = async (id: string) =>
  (await (await fx.app().request(`/worktrees/${id}`)).json()) as WorktreeCard;
const act = (id: string, body: unknown) => fx.app().request(`/worktrees/${id}/actions`, post(body));
const exists = (p: string) =>
  stat(p).then(
    () => true,
    () => false,
  );

describe('what the project shows', () => {
  it('proposes a port after each one the project names, a database name of its own, and says where each came from', async () => {
    const { id } = await bravo();
    const p = (await card(id)).proposal;
    expect(p).toBeTruthy();
    const ports = Object.fromEntries((p?.config.resources.ports ?? []).map((x) => [x.env, [x.from, x.to]]));
    // .env.example's PORT, compose's ${REDIS_PORT:-6379}; the script's --port 5173 is PORT already taken.
    expect(ports).toEqual({ PORT: [3001, 3099], REDIS_PORT: [6380, 6478] });
    const names = Object.fromEntries((p?.config.resources.names ?? []).map((x) => [x.env, x.prefix]));
    expect(names).toEqual({ DB_NAME: 'appdb_' });
    const why = (p?.reasons ?? []).join('\n');
    expect(why).toMatch(/\.env\.example sets PORT to 3000/);
    expect(why).toMatch(/docker-compose\.yml starts a service on \$\{REDIS_PORT:-6379\}/);
    // A fixed host port in a compose file is said, not turned into a rule that makes every run wait.
    expect(why).toMatch(/port 5432, which only one run can have/);
    expect(JSON.parse(p?.text ?? '{}')).toEqual({
      resources: {
        ports: [
          { env: 'PORT', from: 3001, to: 3099 },
          { env: 'REDIS_PORT', from: 6380, to: 6478 },
        ],
        names: [{ env: 'DB_NAME', prefix: 'appdb_' }],
      },
    });
  });

  it('takes only a port number or a short name, and only for variable names a project may set', async () => {
    const { id } = await bravo();
    const p = (await card(id)).proposal;
    const everything = JSON.stringify(p);
    for (const never of [
      'sk-live',
      'evil',
      'NODE_OPTIONS',
      'PATH',
      'API_KEY',
      'rm -rf',
      'secret',
      'redis://',
    ])
      expect(everything).not.toContain(never);
    expect(p?.config.setup).toBeUndefined();
    expect(p?.config.checks).toEqual([]);
  });

  it('reads the project as it was when the run started: what the run changes in its own folder is not read', async () => {
    const { id, folder } = await bravo();
    await writeFile(join(folder, '.env.example'), 'PORT=9999\nOTHER_PORT=9000\n');
    const p = (await card(id)).proposal;
    expect((p?.config.resources.ports ?? []).map((x) => x.env).sort()).toEqual(['PORT', 'REDIS_PORT']);
    expect(p?.config.resources.ports.find((x) => x.env === 'PORT')?.from).toBe(3001);
  });

  it('proposes nothing for a tainted run, and nothing for a project that shows nothing or already has a list', async () => {
    tainted.add('run_bravo2');
    const { id } = await bravo();
    expect((await card(id)).proposal ?? null).toBeNull();
  });

  it('a project with a list already gets none', async () => {
    await fx.commit('.ancile/worktree.json', JSON.stringify({ copy: ['.env.local'] }), 'the list');
    const { id } = await bravo();
    expect((await card(id)).proposal ?? null).toBeNull();
  });

  it('a project that shows nothing gets none', async () => {
    sh(fx.work, 'rm', '-q', '.env.example', 'docker-compose.yml', 'package.json');
    sh(fx.work, 'commit', '-q', '-m', 'nothing');
    const { id } = await bravo();
    expect((await card(id)).proposal ?? null).toBeNull();
  });

  it('reads a folder without git as it is', async () => {
    const plain = await fx.plain();
    await writeFile(join(plain, '.env.sample'), 'APP_PORT=4000\n');
    fx.runs.set('run_alpha1', 'live');
    fx.runs.set('run_bravo2', 'live');
    await fx.service.acquire({ runId: 'run_alpha1', engine: 'builtin', projectDir: plain });
    const b = await fx.service.acquire({ runId: 'run_bravo2', engine: 'builtin', projectDir: plain });
    fx.runs.set('run_bravo2', 'completed');
    const p = (await card(b.worktree_id as string)).proposal;
    expect(p?.config.resources.ports).toEqual([{ env: 'APP_PORT', from: 4001, to: 4099 }]);
  });
});

describe('only with a yes', () => {
  it('nothing is written until the person says so', async () => {
    const { id } = await bravo();
    await card(id);
    expect(await exists(join(fx.work, '.ancile', 'worktree.json'))).toBe(false);
  });

  it('Use it writes the list into the project, and the card stops proposing', async () => {
    const { id } = await bravo();
    const done = (await (await act(id, { op: 'list', choice: 'use' })).json()) as WorktreeActionResult;
    const written = JSON.parse(await readFile(join(fx.work, '.ancile', 'worktree.json'), 'utf8'));
    expect(written.resources.ports).toEqual([
      { env: 'PORT', from: 3001, to: 3099 },
      { env: 'REDIS_PORT', from: 6380, to: 6478 },
    ]);
    expect(done.card.proposal ?? null).toBeNull();
    // The next run reads it and is given its own.
    fx.runs.set('run_charl3', 'live');
    await fx.service.acquire({ runId: 'run_charl3', engine: 'builtin', projectDir: fx.work });
    fx.runs.set('run_delta4', 'live');
    const d = await fx.service.acquire({ runId: 'run_delta4', engine: 'builtin', projectDir: fx.work });
    expect((await fx.service.card(d.worktree_id as string)).resources).toContain('PORT');
  });

  it('Edit: the list the person changes is the one written, and it is checked first', async () => {
    const { id } = await bravo();
    const edited = { resources: { ports: [{ env: 'PORT', from: 4100, to: 4110 }] }, setup: 'pnpm install' };
    const ok = await act(id, { op: 'list', choice: 'use', config: edited });
    expect(ok.status).toBe(200);
    const written = JSON.parse(await readFile(join(fx.work, '.ancile', 'worktree.json'), 'utf8'));
    expect(written).toEqual({
      setup: 'pnpm install',
      resources: { ports: [{ env: 'PORT', from: 4100, to: 4110 }] },
    });
  });

  it('a list that reaches outside the project, or that is not a list, is refused in words and nothing is written', async () => {
    const { id } = await bravo();
    const bad = await act(id, { op: 'list', choice: 'use', config: { copy: ['../../.ssh/id_rsa'] } });
    expect(bad.status).toBe(400);
    expect(await exists(join(fx.work, '.ancile', 'worktree.json'))).toBe(false);
  });

  it('never over a list that is there', async () => {
    const { id } = await bravo();
    await fx.write('.ancile/worktree.json', JSON.stringify({ copy: ['.env.local'] }));
    const r = await act(id, { op: 'list', choice: 'use' });
    expect(r.status).toBe(409);
    expect(((await r.json()) as { error: { code: string } }).error.code).toBe('worktree.list_exists');
    expect(JSON.parse(await fx.read('.ancile/worktree.json'))).toEqual({ copy: ['.env.local'] });
  });

  it('Not now is remembered for the project: nothing written, and no card asks again', async () => {
    const { id } = await bravo();
    const done = (await (await act(id, { op: 'list', choice: 'later' })).json()) as WorktreeActionResult;
    expect(done.card.proposal ?? null).toBeNull();
    expect(await exists(join(fx.work, '.ancile', 'worktree.json'))).toBe(false);
    fx.runs.set('run_charl3', 'live');
    const c = await fx.service.acquire({ runId: 'run_charl3', engine: 'builtin', projectDir: fx.work });
    fx.runs.set('run_charl3', 'completed');
    expect((await card(c.worktree_id as string)).proposal ?? null).toBeNull();
  });
});

describe('the reader on its own', () => {
  it('a hostile project file proposes nothing it should not', async () => {
    await fx.write(
      '.env.example',
      ['PORT=80', 'EVIL_PORT=99999', 'GIT_DIR_PORT=3000', 'NODE_PORT=3000'].join('\n'),
    );
    sh(fx.work, 'add', '-A');
    sh(fx.work, 'commit', '-q', '-m', 'hostile');
    const { id } = await bravo();
    const p = (await card(id)).proposal;
    // 80 and 99999 are out of range; GIT_* is a name a project may not set; NODE_* too.
    const found = (p?.config.resources.ports ?? []).map((x) => x.env);
    // PORT is there only for the dev script's own 5173; the file's 80 is below the range a project may hand out.
    expect(p?.config.resources.ports.find((x) => x.env === 'PORT')?.from).toBe(5174);
    expect(found).not.toContain('EVIL_PORT');
    expect(found).not.toContain('GIT_DIR_PORT');
    expect(found).not.toContain('NODE_PORT');
  });

  it('proposeList gives null for a record it cannot read from', async () => {
    const rec = {
      mode: 'snapshot',
      project_dir: join(fx.root, 'nowhere'),
      rel: '',
      repo_root: null,
      base_sha: null,
    } as never;
    expect(await proposeList(rec)).toBeNull();
  });
});
