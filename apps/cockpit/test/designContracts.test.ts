/**
 * ------------------------------------------------------------------
 *  Title    |  The design contracts
 *  Ref      |  UR3 · contracts/ · testbed/gallery/contracts.ts
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Every contract is complete and true to the registries
 *           |  it names; the gallery holds each to its story (a
 *           |  declared state with no drawing fails, a contract whose
 *           |  story cannot exist yet is pending, not failing); a
 *           |  planted contract proves the check can fail; the
 *           |  showcase takes its tier from PRO_FEATURES; and the
 *           |  hidden-layer word list, read at run time and never
 *           |  copied, finds nothing in a contract file or the export.
 * ------------------------------------------------------------------
 */

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { INTENTS } from '@nvx/aperture';
import { actionById } from '@nvx/contracts/actions';
import { isSignal, isTopic } from '@nvx/contracts/bus';
import {
  ATTENTION_CLASSES,
  type DesignContract,
  declaredStates,
  MOTION_INTENTS,
  NONE,
  showcaseOf,
  tierOf,
} from '@nvx/contracts/design-contract';
import { ALL_ACTIONS } from '@nvx/contracts/key-actions-registry';
import { PRO_FEATURES } from '@nvx/contracts/pro';
import { entryById } from '@nvx/contracts/settings-registry';
import { describe, expect, it } from 'vitest';
import { CONTRACTS, PENDING } from '../src/contracts';
import { defineContract } from '../src/contracts/define';
import { drawnStory, plantedContract, plantedStory } from '../src/contracts/planted';
import { hiddenWordHits, showcaseExport } from '../src/contracts/showcase';
import { CLASS_ORDER } from '../src/runtime/attention';
import { checkContract, contractGaps, contractInfo } from '../testbed/gallery/contracts';
import type { Story } from '../testbed/gallery/types';

const modules = import.meta.glob<Story>('../src/**/*.stories.tsx', { eager: true, import: 'default' });
const stories = new Map(Object.values(modules).map((s) => [s.id, s]));

const here = dirname(fileURLToPath(import.meta.url));
const proposed = (list: unknown): string[] => (Array.isArray(list) ? (list as string[]) : []);

describe('every contract', () => {
  it('is complete: the ones there should be, with a showcase line each', () => {
    // LT2: contracts in `*.contract.ts` files are found by name, so this list only has to hold the ones
    // that came before; a new contract is not added here. Ids stay unique either way.
    const ids = CONTRACTS.map((c) => c.id);
    expect(new Set(ids).size, 'a contract id appears twice').toBe(ids.length);
    expect(ids.sort()).toEqual(
      expect.arrayContaining(
        [
          'approvals.card',
          // S5, FC5
          'drawer.correct-this',
          'sources.text-editor',
          // K2a
          'palette.keystone',
          // EH1b
          'engines.cards',
          'terminal.tile',
          'thread.composer',
          'thread.verdict',
          // WB2a
          'search.look',
          'search.settings',
          // FW3
          'flows.node',
          // FB1, PS1: the payment order editor and the status bar's fabric instrument.
          'fabric.sources',
          'fabric.budget',
          'fabric.instrument',
          // WS4a
          'workspace.tiler',
          // UX1a
          'workspace.sidespace',
          // SC4
          'safety.need-to-know-ask',
          'safety.need-to-know-trim',
          // PV2a
          'plans.cards',
          'portability.settings',
          // IL1a
          'learned.settings',
          // PX1
          'workspace.back',
          'shell.lamps',
          'app.starting',
          // SK1
          'settings.jobs',
          // EH1e
          'ops.mcp-pool',
          // R1
          'auto.tiers',
          'auto.review-settings',
          // AZ1
          'auto.decided',
          'approvals.similar',
          // RF1a
          'efficiency.value-map',
          'efficiency.lean-context',
          'efficiency.presets',
          // RF1c
          'efficiency.retro',
          // SC11
          'cases.intake',
          // C2
          'compute.guard',
          // UO1a: the first four component families
          'aperture.controls',
          'aperture.inputs',
          'aperture.toggles',
          'aperture.tabs',
          // DR1: what was recovered, and the tested backup row
          'recovered.strip',
          'backups.status',
          // UO1b: the raised layers
          'aperture.dialogs',
          'aperture.menus',
          'aperture.popovers',
          'aperture.tips',
          'aperture.toasts',
          // UO1d: bars, lists and tables
          'aperture.bars',
          'aperture.lists',
          'aperture.tables',
          // UO1c: tiles as slabs
          'aperture.tiles',
          // UO1e: the tab strip in a tile's head
          'aperture.tiletabs',
        ].sort(),
      ),
    );
    for (const c of CONTRACTS) {
      expect(c.showcase.what.length, c.id).toBeLessThanOrEqual(140);
      expect(c.showcase.how.length, c.id).toBeLessThanOrEqual(140);
    }
  });

  it('refuses a contract with a field missing, naming it', () => {
    const { settings: _gone, ...rest } = CONTRACTS[0] as DesignContract;
    expect(() => defineContract(rest as never)).toThrow(/settings/);
  });

  it('uses the attention classes in the arbiter order', () => {
    expect([...CLASS_ORDER]).toEqual([...ATTENTION_CLASSES]);
  });

  it('names only motion intents that exist, the same ten as D11', () => {
    expect([...MOTION_INTENTS].sort()).toEqual(Object.keys(INTENTS).sort());
  });

  it('names signals that exist, unless it says they are proposed (and then they do not)', () => {
    for (const c of CONTRACTS) {
      const named = [
        ...(c.signals.emits === NONE ? [] : c.signals.emits),
        ...(c.signals.uses === NONE ? [] : c.signals.uses),
      ];
      const prop = proposed(c.signals.proposed);
      for (const n of named) {
        const real = isSignal(n) || isTopic(n);
        expect(real, `${c.id}: ${n} is ${prop.includes(n) ? 'proposed but declared' : 'not declared'}`).toBe(
          !prop.includes(n),
        );
      }
      for (const p of prop) expect(named, `${c.id}: ${p} is listed as proposed but not named`).toContain(p);
    }
  });

  it('names actions and settings that exist, unless it says they are proposed (and then they do not)', () => {
    for (const c of CONTRACTS) {
      // The key and layout actions (KB1's, the terminal's, the tiler's) are registry actions too.
      for (const a of c.actions === NONE ? [] : c.actions)
        expect(!!actionById(a.id) || ALL_ACTIONS.some((k) => k.id === a.id), `${c.id}: action ${a.id}`).toBe(
          !a.proposed,
        );
      for (const s of c.settings === NONE ? [] : c.settings)
        expect(!!entryById(s.row), `${c.id}: setting ${s.row}`).toBe(!s.proposed);
    }
  });

  it('is the terminal’s own words, word for word, in its own file', () => {
    const t = CONTRACTS.find((c) => c.id === 'terminal.tile') as DesignContract;
    expect(t.help).toBe(
      "A shell in this notebook's project folder, with each agent's commands in a tab of their own.",
    );
    expect(t.sizes.fine.min).toEqual([320, 160]);
    expect(t.sizes.touch.min).toEqual([360, 200]);
    expect(t.givesWay.never).toEqual(['the prompt', "the running command's Stop", "an agent tab's lock"]);
    expect(t.motion).toEqual(['stream', 'arrive', 'alert', 'lift']);
    expect(t.attention.class).toBe('live');
    // 27, and the 11 more its story draws (DX5: a state the story draws is a state the contract declares).
    expect(declaredStates(t)).toHaveLength(38);
    expect(t.privacy.private).toBe(
      'In a private notebook, what an agent reads from the terminal stays on this computer.',
    );
    expect(t.signals.emits).toEqual([
      'terminal.command.started',
      'terminal.command.ended',
      'terminal.agent.state',
    ]);
  });
});

describe('the gallery holds a contract to its story', () => {
  it('finds a story for every contract, and every story with a contract in the list', () => {
    for (const s of stories.values())
      if (s.contract)
        expect(
          CONTRACTS.map((c) => c.id),
          `${s.id} carries a contract that is not listed`,
        ).toContain(s.contract.id);
    for (const c of CONTRACTS) {
      const s = stories.get(c.gallery.story);
      if (s) expect(s.contract?.id, `${s.id} does not carry ${c.id}`).toBe(c.id);
    }
  });

  for (const c of CONTRACTS) {
    const story = stories.get(c.gallery.story);
    const status = checkContract(c, story, PENDING[c.id]);
    // A contract whose story cannot exist yet is reported, and does not fail.
    if (status.status === 'pending') it.skip(`${c.id}: pending. ${status.reason}`, () => undefined);
    else
      it(`${c.id}: every declared state is drawn by ${c.gallery.story}`, () => {
        expect(status.status === 'failed' ? status.why : '').toBe('');
        expect(story).toBeDefined();
        expect(contractGaps(c, story)).toEqual([]);
      });
  }

  it('has no contract pending: the terminal’s story exists and carries its contract', () => {
    expect(Object.keys(PENDING)).toEqual([]);
    expect(stories.has('terminal.tile')).toBe(true);
  });

  it('draws every state a contract declares: counts the states each story really has', () => {
    for (const id of ['thread.verdict', 'approvals.card', 'thread.composer']) {
      const c = CONTRACTS.find((x) => x.id === id) as DesignContract;
      const info = contractInfo(c, stories.get(id) as Story);
      expect(info.missing, id).toEqual([]);
      expect(info.declared.length).toBeGreaterThan(5);
      expect(info.widths).toEqual(c.gallery.widths);
    }
  });
});

describe('a test of the test', () => {
  it('fails a planted contract whose story does not draw a declared state', () => {
    expect(contractGaps(plantedContract, plantedStory)).toEqual(['ansi-art']);
    const r = checkContract(plantedContract, plantedStory);
    expect(r.status).toBe('failed');
    if (r.status === 'failed') {
      expect(r.missing).toEqual(['ansi-art']);
      expect(r.why).toMatch(/declares ansi-art; planted\.tile has no drawing for it/);
    }
  });

  it('passes once the state is drawn', () => {
    expect(checkContract(plantedContract, drawnStory).status).toBe('ok');
  });

  it('does not count a state the story marks "not applicable"', () => {
    const story = { states: { rest: { render: () => null }, ansiArt: { na: 'it is not applicable here' } } };
    expect(contractGaps(plantedContract, story as never)).toEqual(['ansi-art']);
  });

  it('fails a contract with no story at all, unless it is pending with a TODO', () => {
    expect(checkContract(plantedContract, undefined).status).toBe('failed');
    expect(checkContract(plantedContract, undefined, 'TODO(phase-6): later').status).toBe('pending');
    // Pending never excuses a story that exists and lacks a state.
    expect(checkContract(plantedContract, plantedStory, 'TODO(phase-6): later').status).toBe('failed');
  });

  it('wants a fidelity a contract declares to be one the story asks for', () => {
    const c = defineContract({
      ...(plantedContract as never as Record<string, unknown>),
      states: { shared: ['rest', 'performance'], own: 'None' },
    } as never);
    expect(contractGaps(c, plantedStory)).toEqual(['performance']);
    expect(contractGaps(c, { ...plantedStory, meta: { variants: ['performance'] } })).toEqual([]);
  });

  it('leaves the worlds and dials to the runner, which draws every story that way', () => {
    const c = defineContract({
      ...(plantedContract as never as Record<string, unknown>),
      states: { shared: ['rest', 'day', 'night', 'reduced-motion', 'high-contrast', 'touch'], own: 'None' },
    } as never);
    expect(contractGaps(c, plantedStory)).toEqual([]);
  });
});

describe('the showcase', () => {
  it('writes id, name, what, how and tier for each contract', () => {
    const out = showcaseExport();
    expect(out.map((e) => e.id)).toEqual(CONTRACTS.map((c) => c.id));
    for (const e of out) expect(Object.keys(e).sort()).toEqual(['how', 'id', 'name', 'tier', 'what']);
  });

  it('takes the tier from PRO_FEATURES: today’s five are Free', () => {
    for (const e of showcaseExport()) expect(e.tier).toBe('free');
    for (const c of CONTRACTS) expect(tierOf(c)).toBe('free');
  });

  it('calls a contract Pro when its feature is in PRO_FEATURES, and only then', () => {
    const base = CONTRACTS[0] as DesignContract;
    for (const f of PRO_FEATURES) {
      const pro = { ...base, showcase: { ...base.showcase, featureId: f } };
      expect(showcaseOf(pro).tier).toBe('pro');
    }
  });
});

describe('the hidden-layer word list', () => {
  const find = (): string | null => {
    for (let dir = here; ; dir = dirname(dir)) {
      const p = join(dir, 'docs', 'specs', '0.2.0', 'studies', 'hidden-words.txt');
      if (existsSync(p)) return p;
      if (dirname(dir) === dir) return null;
    }
  };

  it('matches whole words and phrases, ignoring case', () => {
    expect(hiddenWordHits('a Plaster wall', ['plaster'])).toEqual(['plaster']);
    expect(hiddenWordHits('plasterwork', ['plaster'])).toEqual([]);
    expect(hiddenWordHits('stone wall, dark', ['stone wall'])).toEqual(['stone wall']);
    expect(hiddenWordHits('anything', ['', '  '])).toEqual([]);
  });

  const list = find();
  // Where the list is not on this computer (a public clone) the check is skipped, as the build step skips it.
  (list ? it : it.skip)(
    'finds nothing in a contract file, the schema or the export (the word is not shown)',
    () => {
      const words = readFileSync(list as string, 'utf8').split(/\r?\n/);
      const dir = resolve(here, '..', 'src', 'contracts');
      const files = [
        ...readdirSync(dir)
          .filter((f) => /\.(ts|tsx)$/.test(f))
          .map((f) => join(dir, f)),
        resolve(here, '..', '..', '..', 'packages', 'contracts', 'src', 'design-contract.ts'),
      ];
      const bad = files.filter((f) => hiddenWordHits(readFileSync(f, 'utf8'), words).length > 0);
      expect(
        bad,
        'a file holds a word from the hidden-layer list (not shown): describe it by material and light',
      ).toEqual([]);
      expect(hiddenWordHits(JSON.stringify(showcaseExport()), words)).toEqual([]);
    },
  );
});
