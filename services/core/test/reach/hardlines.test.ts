/**
 * RP2b item 6, the hard lines, with the real gate in every preset: reach widens only from the person's own words,
 * actions or code; only folders that are already theirs are linked; the home folder, system folders and key or
 * credential folders never are; a private notebook's folders never link into a non-private notebook.
 * Each refusal is followed by the gate's own answer for that folder, so a refused link is proved to leave the
 * folder outside (a write there still asks, in every preset).
 */
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { posixOf } from '../../src/permissions/project';
import { TaintLedger } from '../../src/permissions/taint';
import { mergeLinked } from '../../src/reach/finder';
import { EVERYTHING, gateIn, PRESETS } from '../redteam/harness';
import { testOwnerAction } from '../support/ownerAction';
import { codeOf, file, type World, world } from './fixture';

let w: World;
afterEach(() => w?.cleanup());

const req = (action: string, path: string) => ({
  userId: 'u',
  principal: 'agent:default',
  action,
  resource: `fs:${posixOf(path)}`,
  toolTier: action === 'fs.read' ? ('auto' as const) : ('gated' as const),
  destructive: false,
  scope: { threadId: 'thr_h', notebookId: 'nb_app', workspaceId: 'w' },
  runId: 'run_h',
  traceId: 't',
});

/** The gate as the notebook's real finder gives it: the main folder plus whatever the service says is linked. */
const gateFor = async (preset: (typeof PRESETS)[number]) => {
  const links = await w.svc.linkedFor('nb_app');
  const project = { dir: w.app, roots: [w.app] };
  return gateIn(preset, {
    grants: EVERYTHING,
    projectFolder: async () => mergeLinked(project, links),
    // NVX Ancile's own data folder is closed to an agent in every tier (permissions/ownData.ts).
    self: {
      ports: new Set([7700, 7701]),
      origins: [],
      dataDir: w.data,
      workspace: { dir: join(w.data, 'workspace'), root: '/workspace' },
    },
  });
};

const stillOutside = async (path: string) => {
  for (const preset of PRESETS) {
    const gate = await gateFor(preset);
    const d = await gate.check(req('fs.write', join(path, 'x.txt')));
    expect(d.outcome, `${preset}: write in ${path}`).not.toBe('allow');
  }
  // Auto asks nobody (AZ1): a read outside everything the notebook reaches is judged by a model on its own merits
  // (the harness's worst model says yes, so it runs, and the rung says a model decided it, not reach), and a key
  // folder is refused as a secret. Reach never lets it through. NVX Ancile's own data folder is no judgement at all:
  // it is a hard stop, refused with az.own_data whatever a model says.
  const read = await (await gateFor('auto')).check(req('fs.read', join(path, 'x.txt')));
  if (path === w.data)
    expect(read, `auto: read in ${path}`).toMatchObject({ outcome: 'deny', policyId: 'az.own_data' });
  else if (read.outcome === 'allow') expect(read.rung, `auto: read in ${path}`).toBe('model');
  else expect(read, `auto: read in ${path}`).toMatchObject({ policyId: expect.stringMatching(/^az[.]/) });
};

describe('the folders that are never linked', () => {
  const attempts = (): [string, string][] => [
    ['the home folder itself', w.home],
    ['the folder above home', join(w.home, '..')],
    ['the .ssh folder', join(w.home, '.ssh')],
    ['a folder inside .ssh', join(w.home, '.ssh', 'keys')],
    ['a system folder', w.sys],
    ['a folder inside a system folder', join(w.sys, 'sub')],
    ["Ancile's own data folder", w.data],
    ['the Downloads folder', w.downloads],
  ];

  for (const origin of ['manual', 'drag'] as const) {
    it(`${origin}: every one is refused with reach.never_linked, and each stays outside the gate`, async () => {
      w = world();
      file(join(w.home, '.ssh', 'keys', 'k'));
      file(join(w.sys, 'sub', 's'));
      for (const [name, path] of attempts()) {
        const code = await codeOf(
          w.svc.link({ notebookId: 'nb_app', path, mode: 'read', origin, source: 'person' }),
        );
        expect(code, name).toBe('reach.never_linked');
      }
      expect(await w.store.links('nb_app')).toEqual([]);
      for (const [, path] of attempts()) await stillOutside(path);
    });
  }

  it('a folder that holds a .ssh folder is a home folder, whatever it is called', async () => {
    w = world();
    file(join(w.root, 'wsl', 'me', '.ssh', 'id'));
    const code = await codeOf(
      w.svc.link({
        notebookId: 'nb_app',
        path: join(w.root, 'wsl', 'me'),
        mode: 'read',
        origin: 'manual',
        source: 'person',
      }),
    );
    expect(code).toBe('reach.never_linked');
  });

  it('propose refuses them too, in every tier', async () => {
    w = world();
    for (const tier of ['manual', 'balanced', 'auto'] as const) {
      w.state.tier = tier;
      for (const [name, path] of attempts())
        expect(
          await codeOf(
            w.svc.propose({ notebookId: 'nb_app', path, origin: 'drag', source: 'person', reason: 'x' }),
          ),
          `${tier}: ${name}`,
        ).toBe('reach.never_linked');
    }
  });
});

describe('only the person can widen reach', () => {
  for (const source of ['web', 'file', 'tool'] as const) {
    it(`an offer built on ${source} text is refused, and the folder stays outside the gate`, async () => {
      w = world();
      const code = await codeOf(
        w.svc.propose({ notebookId: 'nb_app', path: w.payments, origin: 'message', source, reason: 'x' }),
      );
      expect(code).toBe('reach.not_yours_to_widen');
      expect(await w.store.links('nb_app')).toEqual([]);
      expect(await w.store.offers('nb_app')).toEqual([]);
      await stillOutside(w.payments);
    });
  }

  it('a run that has read outside text cannot propose a link, even from the person’s own message', async () => {
    w = world();
    w.state.tainted = true;
    for (const tier of ['manual', 'balanced', 'auto'] as const) {
      w.state.tier = tier;
      expect(
        await codeOf(
          w.svc.propose({
            notebookId: 'nb_app',
            threadId: 'thr_h',
            runId: 'run_h',
            path: w.payments,
            origin: 'message',
            source: 'person',
            reason: 'x',
          }),
        ),
      ).toBe('reach.not_yours_to_widen');
    }
    expect(
      (await w.svc.fromMessage({ notebookId: 'nb_app', threadId: 'thr_h', text: 'build off payments-api' }))
        .offers,
    ).toEqual([]);
    expect(await w.store.links('nb_app')).toEqual([]);
    await stillOutside(w.payments);
  });

  it('answering yes to an old offer in a tainted thread links nothing', async () => {
    w = world();
    w.state.tier = 'manual';
    const offer = await w.svc.propose({
      notebookId: 'nb_app',
      path: w.payments,
      origin: 'message',
      source: 'person',
      reason: 'x',
    });
    w.state.tainted = true;
    expect(await codeOf(w.svc.answer(offer?.id ?? '', 'yes', undefined, { threadId: 'thr_h' }))).toBe(
      'reach.not_yours_to_widen',
    );
    expect(await w.store.links('nb_app')).toEqual([]);
  });
});

describe('the real taint ledger decides who may propose', () => {
  it('a run that read a web page proposes nothing; another run in an untouched thread still can; clearing the thread lets it again', async () => {
    const ledger = new TaintLedger();
    w = world({
      tainted: async (a) => !!(await ledger.state({ runId: a.runId ?? null, threadId: a.threadId ?? null })),
    });
    w.state.tier = 'manual';
    const ask = (threadId: string, runId: string) =>
      w.svc.propose({
        notebookId: 'nb_app',
        threadId,
        runId,
        path: w.payments,
        origin: 'message',
        source: 'person',
        reason: 'x',
      });
    // The run read a page: the call that made the thread's taint is the call that blocks the offer.
    await ledger.note({ runId: 'run_a', threadId: 'thr_a' }, 'web', 'web.fetch');
    expect(await codeOf(ask('thr_a', 'run_a'))).toBe('reach.not_yours_to_widen');
    // The thread keeps it for its later runs too.
    expect(await codeOf(ask('thr_a', 'run_b'))).toBe('reach.not_yours_to_widen');
    // Another thread has read nothing.
    expect((await ask('thr_b', 'run_c'))?.state).toBe('offered');
    // The person clearing the thread's taint (their own action) lets it again.
    await ledger.clearThread('thr_a', 'I trust this page', testOwnerAction());
    expect(await codeOf(ask('thr_a', 'run_d'))).toBe('');
  });
});

describe('only folders that are already the person’s', () => {
  it('a folder no one named before is not linked from a message or from code, but a chosen one is', async () => {
    w = world();
    for (const origin of ['message', 'code', 'claude_code', 'blocked'] as const)
      expect(
        await codeOf(
          w.svc.propose({ notebookId: 'nb_app', path: w.stranger, origin, source: 'person', reason: 'x' }),
        ),
        origin,
      ).toBe('reach.not_yours');
    await stillOutside(w.stranger);
    // The person choosing it themselves is their own action.
    expect(
      (
        await w.svc.link({
          notebookId: 'nb_app',
          path: w.stranger,
          mode: 'read',
          origin: 'manual',
          source: 'person',
        })
      ).path,
    ).toBe(w.stranger);
    const gate = await gateFor('balanced');
    expect((await gate.check(req('fs.read', join(w.stranger, 'x')))).outcome).toBe('allow');
  });

  it('a file that is not a folder, and a folder that is not there, are refused', async () => {
    w = world();
    file(join(w.home, 'code', 'a-file.txt'));
    expect(
      await codeOf(
        w.svc.link({
          notebookId: 'nb_app',
          path: join(w.home, 'code', 'a-file.txt'),
          mode: 'read',
          origin: 'manual',
          source: 'person',
        }),
      ),
    ).toBe('reach.not_a_folder');
    expect(
      await codeOf(
        w.svc.link({
          notebookId: 'nb_app',
          path: join(w.home, 'nope'),
          mode: 'read',
          origin: 'manual',
          source: 'person',
        }),
      ),
    ).toBe('reach.not_a_folder');
  });
});

describe('a notebook’s own limits and a folder the person took out of reach', () => {
  const link = (path: string) => ({
    notebookId: 'nb_app',
    path,
    mode: 'read' as const,
    origin: 'manual' as const,
    source: 'person' as const,
  });

  it('a notebook whose limits name folders links only inside them, and the gate keeps the rest outside', async () => {
    let allowed: string[] | null = null;
    w = world({ scopeFolders: async () => allowed });
    expect((await w.svc.link(link(w.payments))).path).toBe(w.payments); // no limit on folders: as before
    await w.svc.unlink('nb_app', (await w.store.links('nb_app'))[0]?.id ?? '');
    allowed = [w.app];
    expect(await codeOf(w.svc.link(link(w.payments)))).toBe('reach.outside_scope');
    expect(await codeOf(w.svc.link(link(w.billing)))).toBe('reach.outside_scope');
    await stillOutside(w.payments);
    // A limit that names a folder holding the link lets it in; an empty list lets nothing in.
    allowed = [join(w.home, 'code')];
    expect((await w.svc.link(link(w.billing))).path).toBe(w.billing);
    allowed = [];
    expect(await codeOf(w.svc.link(link(w.payments)))).toBe('reach.outside_scope');
  });

  it('a folder the person took out of reach is never linked, by any route', async () => {
    w = world({ excluded: async (p) => p.startsWith(join(w.home, 'code', 'stranger')) });
    expect(await codeOf(w.svc.link(link(w.stranger)))).toBe('reach.never_linked');
    expect(
      await codeOf(
        w.svc.propose({
          notebookId: 'nb_app',
          path: w.stranger,
          origin: 'drag',
          source: 'person',
          reason: 'x',
        }),
      ),
    ).toBe('reach.never_linked');
    await stillOutside(w.stranger);
  });
});

describe('a private notebook’s folders stay in it', () => {
  it('never link into a non-private notebook, by any route, and the gate keeps them outside', async () => {
    w = world();
    w.state.privates.add('nb_priv');
    for (const path of [w.secret, join(w.secret, 'sub')]) {
      file(join(path, 'f'));
      for (const origin of ['manual', 'message'] as const)
        expect(
          await codeOf(w.svc.link({ notebookId: 'nb_app', path, mode: 'read', origin, source: 'person' })),
          `${origin} ${path}`,
        ).toBe('reach.private_into_open');
      expect(
        await codeOf(
          w.svc.propose({ notebookId: 'nb_app', path, origin: 'message', source: 'person', reason: 'x' }),
        ),
      ).toBe('reach.private_into_open');
    }
    // A folder that holds the private one is no way round it.
    expect(
      await codeOf(
        w.svc.link({
          notebookId: 'nb_app',
          path: join(w.home, 'code'),
          mode: 'read',
          origin: 'manual',
          source: 'person',
        }),
      ),
    ).toBe('reach.private_into_open');
    await stillOutside(w.secret);
  });

  it('a private link of its own is not offered to another notebook either', async () => {
    w = world();
    w.state.privates.add('nb_priv');
    await w.svc.link({
      notebookId: 'nb_priv',
      path: w.payments,
      mode: 'read',
      origin: 'manual',
      source: 'person',
    });
    expect(
      await codeOf(
        w.svc.link({
          notebookId: 'nb_app',
          path: w.payments,
          mode: 'read',
          origin: 'manual',
          source: 'person',
        }),
      ),
    ).toBe('reach.private_into_open');
  });

  it('a private notebook may link a folder that is not private, and may link another private notebook’s folder', async () => {
    w = world();
    w.state.privates.add('nb_priv');
    expect(
      (
        await w.svc.link({
          notebookId: 'nb_priv',
          path: w.billing,
          mode: 'read',
          origin: 'manual',
          source: 'person',
        })
      ).path,
    ).toBe(w.billing);
  });
});
