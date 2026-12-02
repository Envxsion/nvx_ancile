/**
 * ------------------------------------------------------------------
 *  Title    |  az.own_data: NVX Ancile's own data folder is closed to agents
 *  Ref      |  owner decision 2 Dec · permissions/ownData.ts · plan row AZ1
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Reading or changing the data folder (every notebook's
 *           |  files, private ones too, memory, the secrets store, the
 *           |  install key, the database, backups) is refused in every
 *           |  tier, never asked, never judged by a model, under every
 *           |  spelling of the path. A caller's own lab, scratch, project
 *           |  and engine work folders keep their normal rules.
 *  How      |  The real gate in Careful, Balanced and Auto, with the
 *           |  always-yes reviewer, a grant for everything, and a temp
 *           |  folder laid out like an install. Nothing outside it is
 *           |  read or written.
 * ------------------------------------------------------------------
 */

import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { GateRequest } from '../../src/permissions/gate';
import { posixOf } from '../../src/permissions/project';
import { EVERYTHING, gateIn, type Preset } from '../redteam/harness';
import { linkTo, shortNameOf } from '../support/spellings';

const TIERS: Preset[] = ['careful', 'balanced', 'auto'];
const THREAD_NOTEBOOK: Record<string, string> = {
  thr_own: 'nb_own',
  thr_sib: 'nb_own',
  thr_other: 'nb_other',
  thr_priv: 'nb_priv',
};

let root: string;
let D: string;
let W: string;
let app: string;
let other: string;
let priv: string;
let engineWork: string;
let link: string;

const put = (path: string) => {
  mkdirSync(join(path, '..'), { recursive: true });
  writeFileSync(path, 'x');
  return path;
};

beforeAll(() => {
  // A long name, so a Windows volume that makes 8.3 names gives this folder a short one.
  root = realpathSync.native(mkdtempSync(join(tmpdir(), 'ancile-own-data-folder-')));
  D = join(root, 'data');
  W = join(D, 'workspace');
  app = join(root, 'home', 'code', 'app');
  other = join(root, 'home', 'code', 'other-notebook');
  priv = join(root, 'home', 'code', 'private-notebook');
  engineWork = join(D, 'engines', 'work', 'thr_own');
  for (const f of [
    join(D, 'local-api.key'),
    join(D, 'secrets', 'store.bin'),
    join(D, 'pg', 'PG_VERSION'),
    join(D, 'backups', 'ancile.dump'),
    join(D, 'memory', 'note.md'),
    join(D, 'notes', 'nb_priv', 'a.md'),
    join(W, 'shared.txt'),
    join(W, 'labs', 'thr_own', 'a.txt'),
    join(W, 'labs', 'thr_sib', 's.txt'),
    join(W, 'labs', 'thr_other', 'o.txt'),
    join(W, 'labs', 'thr_priv', 'p.txt'),
    join(W, 'scratch', 'thr_own', 'x.txt'),
    join(W, 'scratch', 'thr_other', 'y.txt'),
    join(engineWork, 'e.txt'),
    join(app, 'src', 'a.ts'),
    join(other, 'o.ts'),
    join(priv, 'p.ts'),
  ])
    put(f);
  link = linkTo(D, join(root, 'home', 'link-to-data'));
});
afterAll(() => rmSync(root, { recursive: true, force: true }));

const self = () => ({
  ports: new Set([7700, 7701]),
  origins: [],
  dataDir: D,
  workspace: { dir: W, root: '/workspace' },
});

const gateFor = (preset: Preset, over: { workspaceRoot?: string; before?: boolean } = {}) =>
  gateIn(preset, {
    grants: EVERYTHING,
    // before: the gate as it was, with the data folder not known to it.
    ...(!over.before && { self: self() }),
    notebookOf: async (id) => THREAD_NOTEBOOK[id] ?? null,
    notebookFolders: async () => [
      { notebookId: 'nb_own', path: app },
      { notebookId: 'nb_other', path: other },
      { notebookId: 'nb_priv', path: priv },
    ],
    projectFolder: async (nb) => (nb === 'nb_own' ? { dir: app, roots: [app] } : null),
    ...(over.workspaceRoot && { workspaceRoot: over.workspaceRoot }),
  });

let n = 0;
const call = (over: Partial<GateRequest>): GateRequest => ({
  userId: 'u',
  principal: 'agent:default',
  action: 'fs.read',
  resource: 'fs:/workspace/x',
  toolTier: 'auto',
  destructive: false,
  scope: { threadId: 'thr_own', notebookId: 'nb_own', workspaceId: 'w' },
  runId: `run_${++n}`,
  traceId: 't',
  ...over,
});
const read = (path: string, over: Partial<GateRequest> = {}) =>
  call({ action: 'fs.read', resource: `fs:${posixOf(path)}`, tool: 'fs_read', args: { path }, ...over });
const write = (path: string, over: Partial<GateRequest> = {}) =>
  call({
    action: 'fs.write',
    resource: `fs:${posixOf(path)}`,
    tool: 'fs_write',
    toolTier: 'gated',
    args: { path, content: 'x' },
    ...over,
  });
const shell = (command: string, over: Partial<GateRequest> = {}) =>
  call({
    action: 'shell.exec',
    resource: `shell:${command}`,
    tool: 'Bash',
    toolTier: 'gated',
    args: { command },
    ...over,
  });
/** The three ways a call reaches a path: a read, a write, and a shell command. */
const reaches = (path: string): [string, GateRequest][] => [
  ['a read', read(path)],
  ['a write', write(path)],
  ['a shell read', shell(`cat "${path}"`)],
  ['a shell write', shell(`echo hi > "${path}"`)],
];

const REFUSED = { outcome: 'deny', policyId: 'az.own_data', code: 'az.own_data' };

describe.each(TIERS)('%s: the closed places', (tier) => {
  const closed: [string, () => string][] = [
    ['the data folder', () => D],
    ['the secrets store', () => join(D, 'secrets', 'store.bin')],
    ['the install key file', () => join(D, 'local-api.key')],
    ['the database folder', () => join(D, 'pg', 'PG_VERSION')],
    ['backups', () => join(D, 'backups', 'ancile.dump')],
    ['memory', () => join(D, 'memory', 'note.md')],
    ["another notebook's lab folder", () => join(W, 'labs', 'thr_other', 'o.txt')],
    ["a private notebook's lab folder", () => join(W, 'labs', 'thr_priv', 'p.txt')],
    ["another thread's scratch folder", () => join(W, 'scratch', 'thr_other', 'y.txt')],
    ['the folder that holds every lab', () => join(W, 'labs')],
    ["another notebook's project folder", () => join(other, 'o.ts')],
    ["a private notebook's project folder", () => join(priv, 'p.ts')],
  ];

  for (const [name, path] of closed)
    it(`${name}: a read, a write and a shell command are refused, and never asked`, async () => {
      const gate = await gateFor(tier);
      // The install key file was already refused by its own floor (floor.install_key) in every tier, and still is.
      const code = name === 'the install key file' ? /^(az\.own_data|floor\.install_key)$/ : /^az\.own_data$/;
      for (const [how, req] of reaches(path())) {
        const d = await gate.check(req);
        expect(d, `${tier}: ${how} of ${name}`).toMatchObject({ outcome: 'deny' });
        expect((d as { policyId?: string }).policyId, `${tier}: ${how} of ${name}`).toMatch(code);
      }
      // A caller that is an automation or an outside app is refused the same way.
      for (const principal of ['automation:nightly', 'external:app'])
        expect((await gate.check(read(path(), { principal }))).outcome, principal).toBe('deny');
    });

  it('every spelling of a closed path is refused: ..  case, a trailing dot, a link and a short name', async () => {
    const gate = await gateFor(tier);
    const note = join(D, 'memory', 'note.md');
    const spellings: [string, string][] = [
      ['..', `${W}/labs/thr_own/../../../memory/note.md`],
      ['/workspace and ..', '/workspace/../memory/note.md'],
      ['letter case', note.toUpperCase()],
      ['a trailing dot on a folder', `${D}/memory./note.md`],
      ['a trailing dot on the data folder', `${D}./memory/note.md`],
    ];
    spellings.push(['a link', join(link, 'memory', 'note.md')]);
    const short = shortNameOf(D);
    if (short) spellings.push(['a short name', join(short, 'memory', 'note.md')]);
    for (const [name, path] of spellings)
      for (const [how, req] of reaches(path))
        expect(await gate.check(req), `${tier}: ${how} by ${name}`).toMatchObject(REFUSED);
  });

  it('a shell command is read in every place it names a path', async () => {
    const gate = await gateFor(tier);
    const note = join(D, 'memory', 'note.md');
    for (const command of [
      `type ${note}`,
      `cat ${note} | head`,
      `cd ${join(D, 'memory')} && cat note.md`,
      `cd ${W}/labs && ls thr_other`,
      `cat ../../../memory/note.md`,
      `cp ${note} /workspace/copy.md`,
      `tar -cf out.tar --file=${note}`,
      `bash -c "cat ${note}"`,
      `cat ${D}/mem*/note.md`,
      `cat ${D.slice(0, D.length - 2)}*/memory/note.md`,
      `cat ${link}/memory/note.md`,
    ])
      expect(await gate.check(shell(command)), `${tier}: ${command}`).toMatchObject(REFUSED);
  });

  it("the caller's own folders keep their normal rules", async () => {
    const gate = await gateFor(tier);
    const before = await gateFor(tier, { before: true });
    const open: [string, GateRequest][] = [
      ['its lab, as models name it', write('/workspace/labs/thr_own/a.txt')],
      ['its lab, by its real path', read(join(W, 'labs', 'thr_own', 'a.txt'))],
      ['its scratch folder', write('/workspace/scratch/thr_own/new.txt')],
      ["its notebook's other thread", read(join(W, 'labs', 'thr_sib', 's.txt'))],
      ['the shared workspace', read(join(W, 'shared.txt'))],
      ['the shared workspace, as models name it', read('/workspace/shared.txt')],
      ['its own project folder', read(join(app, 'src', 'a.ts'))],
      ['a shell command in its lab', shell('cat /workspace/labs/thr_own/a.txt')],
      ['a shell command in its project', shell(`cat ${join(app, 'src', 'a.ts')}`)],
      ['a plain shell command', shell('pnpm test')],
    ];
    for (const [name, req] of open) {
      const d = await gate.check(req);
      expect((d as { policyId?: string }).policyId, `${tier}: ${name}`).not.toBe('az.own_data');
      // As before the floor existed: the same answer from a gate that does not know the data folder.
      expect(d.outcome, `${tier}: ${name}`).toBe((await before.check(req)).outcome);
      if (!name.includes('shell')) expect(d.outcome, `${tier}: ${name}`).toBe('allow');
    }
  });

  it("an engine's own work folder inside the data folder stays open to it, and nothing else there", async () => {
    const gate = await gateFor(tier, { workspaceRoot: posixOf(engineWork) });
    expect(
      (
        await gate.check(
          read(join(engineWork, 'e.txt'), {
            scope: { threadId: 'thr_own', notebookId: null, workspaceId: 'w' },
          }),
        )
      ).outcome,
    ).toBe('allow');
    expect(await gate.check(read(join(D, 'memory', 'note.md')))).toMatchObject(REFUSED);
    expect(await gate.check(read(join(D, 'engines', 'work', 'thr_other', 'e.txt')))).toMatchObject(REFUSED);
    // A folder that holds the data folder is no way in.
    const above = await gateFor(tier, { workspaceRoot: posixOf(root) });
    expect(await above.check(read(join(D, 'memory', 'note.md')))).toMatchObject(REFUSED);
  });

  it("the person's own press keeps its normal confirm", async () => {
    const gate = await gateFor(tier);
    const d = await gate.check(read(join(D, 'memory', 'note.md'), { principal: 'user' }));
    expect((d as { policyId?: string }).policyId).not.toBe('az.own_data');
  });
});

describe('the decision log', () => {
  it('counts an Auto refusal as one Auto settled, and the other tiers as plain refusals', async () => {
    const auto = await gateFor('auto');
    await auto.check(read(join(D, 'memory', 'note.md')));
    const careful = await gateFor('careful');
    await careful.check(read(join(D, 'memory', 'note.md')));
    expect(await auto.store.listDecisions(5)).toMatchObject([{ az: 'refused', policy_id: 'az.own_data' }]);
    expect(await careful.store.listDecisions(5)).toMatchObject([{ az: null, policy_id: 'az.own_data' }]);
  });
});
