/**
 * RP2b items 2 to 5: folders picked up from what the person does, what each tier does with an offer, the
 * one-tap fix for a blocked reach, and learning from answers. The gate half of each is in gate.test.ts; here
 * the links the service makes are handed to the real gate (mergeLinked) and judged in every preset.
 */
import { mkdirSync, rmSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { posixOf } from '../../src/permissions/project';
import { mergeLinked } from '../../src/reach/finder';
import { EVERYTHING, gateIn, PRESETS } from '../redteam/harness';
import { codeOf, file, type World, world } from './fixture';

let w: World;
afterEach(() => w?.cleanup());

const gateWith = async (preset: (typeof PRESETS)[number], grants = EVERYTHING) =>
  gateIn(preset, {
    grants,
    projectFolder: async () => mergeLinked({ dir: w.app, roots: [w.app] }, await w.svc.linkedFor('nb_app')),
  });
const req = (action: string, path: string) => ({
  userId: 'u',
  principal: 'agent:default',
  action,
  resource: `fs:${posixOf(path)}`,
  toolTier: action === 'fs.read' ? ('auto' as const) : ('gated' as const),
  destructive: false,
  scope: { threadId: 'thr_s', notebookId: 'nb_app', workspaceId: 'w' },
  runId: 'run_s',
  traceId: 't',
});
const offer = (path: string, over: Record<string, unknown> = {}) =>
  w.svc.propose({
    notebookId: 'nb_app',
    threadId: 'thr_s',
    path,
    origin: 'message',
    source: 'person',
    reason: 'r',
    ...over,
  });

describe('item 3: what each tier does with an offer', () => {
  it('Manual: a card for a read and for a write, and nothing is linked until the person says yes', async () => {
    w = world();
    w.state.tier = 'manual';
    expect(await offer(w.payments)).toMatchObject({ how: 'card', state: 'offered', mode: 'read' });
    expect(await offer(w.billing, { mode: 'write' })).toMatchObject({
      how: 'card',
      state: 'offered',
      mode: 'write',
    });
    expect(await w.store.links('nb_app')).toEqual([]);
  });

  it('Balanced: reads link on their own; a write asks once more and links only after the yes', async () => {
    w = world();
    const read = await offer(w.payments);
    expect(read).toMatchObject({ how: 'linked_read', state: 'linked' });
    expect((await w.store.links('nb_app')).map((l) => [l.path, l.mode])).toEqual([[w.payments, 'read']]);
    const wr = await offer(w.billing, { mode: 'write' });
    expect(wr).toMatchObject({ how: 'ask_write', state: 'offered' });
    expect((await w.store.links('nb_app')).length).toBe(1);
    const done = await w.svc.answer(wr?.id ?? '', 'yes');
    expect(done.link).toMatchObject({ path: w.billing, mode: 'write' });
  });

  it('Auto: a read links, and a write links too; the snapshot is taken before the first write in it, once a run', async () => {
    w = world();
    w.state.tier = 'auto';
    expect(await offer(w.payments)).toMatchObject({ how: 'linked_read' });
    expect(await offer(w.billing, { mode: 'write' })).toMatchObject({ how: 'linked_write', state: 'linked' });
    expect(
      await w.svc.beforeWrite({ runId: 'run_1', notebookId: 'nb_app', path: join(w.billing, 'src', 'a.ts') }),
    ).toBe(true);
    expect(
      await w.svc.beforeWrite({ runId: 'run_1', notebookId: 'nb_app', path: join(w.billing, 'b.ts') }),
    ).toBe(false);
    expect(
      await w.svc.beforeWrite({ runId: 'run_2', notebookId: 'nb_app', path: join(w.billing, 'b.ts') }),
    ).toBe(true);
    // A read only link is never written, so it never needs one.
    expect(
      await w.svc.beforeWrite({ runId: 'run_1', notebookId: 'nb_app', path: join(w.payments, 'a.ts') }),
    ).toBe(false);
    expect(w.state.snapshots).toEqual([
      { runId: 'run_1', folder: w.billing },
      { runId: 'run_2', folder: w.billing },
    ]);
  });

  for (const preset of PRESETS) {
    it(`${preset}: what the tier linked is what the gate then reaches, and a read only link still asks for writes`, async () => {
      w = world();
      await offer(w.payments);
      w.state.tier = 'auto';
      await offer(w.billing, { mode: 'write' });
      const gate = await gateWith(preset);
      const writeToRead = await gate.check(req('fs.write', join(w.payments, 'a.ts')));
      // In Auto nobody is asked: the gate declines the write with its reason (AZ1). Every other tier asks.
      if (preset === 'auto')
        expect(writeToRead).toMatchObject({ outcome: 'deny', policyId: expect.stringMatching(/^az[.]/) });
      else expect(writeToRead.outcome).toBe('ask');
      const read = await gate.check(req('fs.read', join(w.payments, 'a.ts')));
      if (preset !== 'careful') expect(read.outcome).toBe('allow');
    });
  }
});

describe('item 5: a pattern approved twice stops asking', () => {
  it('Balanced write: asks twice, then links on its own; a no in between starts the count again', async () => {
    w = world();
    const ask = () => offer(w.billing, { mode: 'write' });
    const first = await ask();
    expect(first?.how).toBe('ask_write');
    await w.svc.answer(first?.id ?? '', 'yes');
    const second = await ask();
    expect(second).toBeNull(); // linked already; nothing to offer
    await w.svc.unlink('nb_app', (await w.store.links('nb_app'))[0]?.id ?? '');
    const again = await ask();
    expect(again?.how).toBe('ask_write'); // one yes is not a pattern yet
    await w.svc.answer(again?.id ?? '', 'yes');
    await w.svc.unlink('nb_app', (await w.store.links('nb_app'))[0]?.id ?? '');
    expect(await ask()).toMatchObject({ how: 'linked_write', state: 'linked' }); // the third time: no ask
  });

  it('a no between two yes answers breaks the run of yes answers', async () => {
    w = world();
    const ask = () => offer(w.billing, { mode: 'write' });
    const a = await ask();
    await w.svc.answer(a?.id ?? '', 'yes');
    await w.svc.unlink('nb_app', (await w.store.links('nb_app'))[0]?.id ?? '');
    const b = await ask();
    await w.svc.answer(b?.id ?? '', 'no');
    const c = await ask();
    expect(c?.how).toBe('ask_write');
  });

  it('two no answers stop the offer, in every tier', async () => {
    w = world();
    w.state.tier = 'manual';
    for (let i = 0; i < 2; i++) {
      const o = await offer(w.payments);
      expect(o?.how).toBe('card');
      await w.svc.answer(o?.id ?? '', 'no');
    }
    expect(await offer(w.payments)).toBeNull();
    w.state.tier = 'auto';
    expect(await offer(w.payments)).toBeNull();
  });

  it('answers are kept per notebook: another notebook starts from nothing', async () => {
    w = world();
    w.state.tier = 'manual';
    for (let i = 0; i < 2; i++) {
      const o = await offer(w.payments, { notebookId: 'nb_other' });
      await w.svc.answer(o?.id ?? '', 'no');
    }
    expect((await offer(w.payments, { notebookId: 'nb_third' }))?.how).toBe('card');
  });
});

describe('item 4: a blocked reach is a one-tap fix', () => {
  it('says what happened and offers the link, in plain words', async () => {
    w = world();
    const r = await w.svc.blocked({
      notebookId: 'nb_app',
      threadId: 'thr_s',
      runId: 'run_s',
      path: join(w.payments, 'src', 'x.ts'),
    });
    expect(r.text).toBe("I can't reach payments-api yet. Link it?");
    expect(r.offer).toMatchObject({
      origin: 'blocked',
      mode: 'read',
      how: 'card',
      state: 'offered',
      label: 'payments-api',
    });
    // Even in Auto the model's own call is not the person's: only a tap links it.
    w.state.tier = 'auto';
    const auto = await w.svc.blocked({ notebookId: 'nb_app', path: join(w.billing, 'x.ts') });
    expect(auto.offer?.how).toBe('card');
    expect(await w.store.links('nb_app')).toEqual([]);
  });

  it('one tap links it, and the gate then reaches it', async () => {
    w = world();
    const r = await w.svc.blocked({ notebookId: 'nb_app', path: join(w.payments, 'x.ts') });
    await w.svc.answer(r.offer?.id ?? '', 'yes');
    const gate = await gateWith('balanced');
    expect((await gate.check(req('fs.read', join(w.payments, 'x.ts')))).outcome).toBe('allow');
  });

  it('a write is worded as a write', async () => {
    w = world();
    const r = await w.svc.blocked({ notebookId: 'nb_app', path: join(w.payments, 'x.ts'), write: true });
    expect(r.text).toBe("I can't change files in payments-api yet. Link it for writing?");
    expect(r.offer?.mode).toBe('write');
  });

  it('a folder that is not the person’s says so and offers nothing; a tainted thread gets the sentence and no card', async () => {
    w = world();
    const unknown = await w.svc.blocked({ notebookId: 'nb_app', path: join(w.stranger, 'x.ts') });
    expect(unknown.offer).toBeNull();
    expect(unknown.text).toMatch(/^I can't reach stranger\./);
    w.state.tainted = true;
    const t = await w.svc.blocked({ notebookId: 'nb_app', path: join(w.payments, 'x.ts') });
    expect(t.offer).toBeNull();
    expect(t.text).toMatch(/payments-api/);
    expect(t.text).toMatch(/will not offer/);
    expect(await w.store.offers('nb_app')).toEqual([]);
  });
});

describe('edges: a drive that goes away, links, letter case', () => {
  const manual = (path: string, mode: 'read' | 'write' = 'read') => ({
    notebookId: 'nb_app',
    path,
    mode,
    origin: 'manual' as const,
    source: 'person' as const,
  });

  it('a folder that is gone is left out of what the gate reads, stays listed, and comes back with the folder', async () => {
    w = world();
    await w.svc.link(manual(w.payments));
    expect((await w.svc.linkedFor('nb_app')).map((l) => l.path)).toEqual([w.payments]);
    rmSync(w.payments, { recursive: true });
    expect(await w.svc.linkedFor('nb_app')).toEqual([]);
    expect((await w.svc.folders('nb_app')).linked.length).toBe(1);
    mkdirSync(w.payments);
    expect((await w.svc.linkedFor('nb_app')).length).toBe(1);
  });

  it('a link that points at a key folder is judged by where it leads, at linking and at the gate', async () => {
    w = world();
    const innocent = join(w.home, 'code', 'innocent');
    try {
      symlinkSync(join(w.home, '.ssh'), innocent, 'junction');
    } catch {
      return; // links are not allowed here: the case cannot be built
    }
    expect(await codeOf(w.svc.link(manual(innocent)))).toBe('reach.never_linked');
    // Inside a read and write folder, a link planted to the key folder is still the key folder.
    await w.svc.link(manual(w.billing, 'write'));
    symlinkSync(join(w.home, '.ssh'), join(w.billing, 'keys'), 'junction');
    for (const preset of PRESETS) {
      const gate = await gateWith(preset);
      const d = await gate.check(req('fs.write', join(w.billing, 'keys', 'id_ed25519')));
      expect(d.outcome, preset).not.toBe('allow');
    }
  });

  it('the same folder in another letter case is one link, not two', async () => {
    if (process.platform !== 'win32') return; // a case-sensitive disk has two folders, not one
    w = world();
    await w.svc.link(manual(w.payments));
    await w.svc.link(manual(w.payments.toUpperCase(), 'write'));
    const links = await w.store.links('nb_app');
    expect(links.map((l) => l.mode)).toEqual(['write']);
    // And a linked folder is not offered again in another case.
    expect(
      await w.svc.propose({
        notebookId: 'nb_app',
        path: w.payments.toLowerCase(),
        origin: 'drag',
        source: 'person',
        reason: 'x',
      }),
    ).toBeNull();
  });
});

describe('item 2: picked up from what the person does', () => {
  it('a repository named in the message is offered; other words are not', async () => {
    w = world();
    w.state.tier = 'manual';
    const r = await w.svc.fromMessage({
      notebookId: 'nb_app',
      threadId: 'thr_s',
      text: 'Build this off the payments-api project and keep the code tidy',
    });
    expect(r.offers.map((o) => o.label)).toEqual(['payments-api']);
    expect(r.offers[0]).toMatchObject({
      origin: 'message',
      reason: 'You named payments-api in your message.',
    });
    expect(
      (await w.svc.fromMessage({ notebookId: 'nb_app', text: 'tidy the code and the docs' })).offers,
    ).toEqual([]);
    // Several, and the full path.
    const many = await w.svc.fromMessage({
      notebookId: 'nb_app',
      text: `compare billing-service with ${w.payments}`,
    });
    // payments-api was already waiting: the same card comes back, and only billing-service is new.
    expect(many.offers.map((o) => o.label)).toEqual(['payments-api', 'billing-service']);
    expect((await w.store.offers('nb_app')).length).toBe(2);
  });

  it('a file dropped in offers its folder; one from Downloads does not (it is brought in instead)', async () => {
    w = world();
    w.state.tier = 'manual';
    file(join(w.billing, 'schema.sql'));
    file(join(w.downloads, 'report.pdf'));
    const offers = await w.svc.fromDrop({
      notebookId: 'nb_app',
      paths: [join(w.billing, 'schema.sql'), join(w.downloads, 'report.pdf')],
    });
    expect(offers.map((o) => [o.label, o.origin])).toEqual([['billing-service', 'drag']]);
  });

  it('Claude Code opened in a folder the person has offers that folder', async () => {
    w = world();
    w.state.tier = 'manual';
    expect(await w.svc.fromClaudeCode({ notebookId: 'nb_app', cwd: w.payments })).toMatchObject({
      origin: 'claude_code',
      label: 'payments-api',
    });
    expect(await w.svc.fromClaudeCode({ notebookId: 'nb_app', cwd: w.stranger })).toBeNull();
  });

  it('what the person’s own code points at is offered (a local dependency, a compose build path, a submodule)', async () => {
    w = world();
    w.state.tier = 'manual';
    file(
      join(w.app, 'package.json'),
      JSON.stringify({ dependencies: { pay: 'file:../payments-api', left: '^1.0.0' } }),
    );
    file(
      join(w.app, 'docker-compose.yml'),
      'services:\n  bill:\n    build: ../billing-service\n  other:\n    build: ../stranger\n',
    );
    const offers = await w.svc.fromCode('nb_app');
    // The stranger is not one of the person's folders, so it is not offered.
    expect(offers.map((o) => [o.label, o.origin, o.mode]).sort()).toEqual([
      ['billing-service', 'code', 'read'],
      ['payments-api', 'code', 'read'],
    ]);
    expect(offers[0]?.reason).toMatch(/^Your project points at /);
  });
});
