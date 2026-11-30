/**
 * UR2 and UR3: the UI signals are declared once, typed and stamped; the design contract has
 * 13 fields in the card's order, a 14th for the tour, "None" is written never left out, and the
 * tier is worked out from PRO_FEATURES.
 */
import { describe, expect, it } from 'vitest';
import { isSignal, SIGNAL_TOPICS, type SignalName, TOPICS } from '../src/bus';
import {
  ATTENTION_CLASSES,
  CONTRACT_FIELDS,
  DesignContract,
  declaredStates,
  MOTION_INTENTS,
  SHARED_STATES,
  showcaseOf,
  storyKeyOf,
  tierOf,
} from '../src/design-contract';
import { PRO_FEATURES } from '../src/pro';

const names = Object.keys(SIGNAL_TOPICS) as SignalName[];

describe('the UI signals', () => {
  it('are the topics the brief names, each a signal published by the Cockpit', () => {
    expect([...names].sort()).toEqual(
      [
        'agents.working',
        'approval.answered',
        'approval.requested',
        'cache.hit',
        'factcheck.started',
        'factcheck.verdict',
        'memory.proposed',
        'privacy',
        'run.updated',
        'spend',
        'terminal.command.ended',
        'terminal.command.started',
        // EH1b: what a program in a terminal tab says about itself (OSC 7501).
        'terminal.agent.state',
      ].sort(),
    );
    for (const [name, t] of Object.entries(SIGNAL_TOPICS)) {
      expect(t.name).toBe(name);
      expect(t.kind).toBe('signal');
      expect(t.publishers).toEqual(['cockpit']);
      expect(t.durability).toBe('ephemeral');
      expect(isSignal(name)).toBe(true);
    }
    expect(isSignal('constructor')).toBe(false);
  });

  it('read every fixture through their own schema', () => {
    for (const t of Object.values(SIGNAL_TOPICS))
      for (const v of t.versions)
        for (const f of v.fixtures) expect(() => v.schema.parse(f), t.name).not.toThrow();
  });

  it('never reach Core: none is in the bus registry', () => {
    // run.updated and approval.requested share a name with a Core event, but they are separate registries.
    for (const t of Object.values(SIGNAL_TOPICS)) expect(Object.values(TOPICS)).not.toContain(t);
  });

  it('stamp the privacy topic private, and keep it to the person’s own window', () => {
    expect(SIGNAL_TOPICS.privacy.stamp).toBe('private');
    expect(SIGNAL_TOPICS.privacy.subscribers).toBe('session');
    expect(SIGNAL_TOPICS.spend.stamp).toBe('standard');
  });

  it('carry no output: the terminal topics are ids, an exit code and a duration', () => {
    const shape = (n: SignalName) =>
      Object.keys((SIGNAL_TOPICS[n].schema as unknown as { shape: object }).shape);
    expect(shape('terminal.command.ended').sort()).toEqual(['command', 'duration_ms', 'exit_code', 'tab']);
    expect(shape('terminal.command.started').sort()).toEqual(['command', 'tab']);
    // A program's own report reaches the window as a tab id and an enum: never its words.
    expect(shape('terminal.agent.state').sort()).toEqual(['state', 'tab']);
    expect(
      SIGNAL_TOPICS['terminal.agent.state'].schema.safeParse({ tab: 't', state: 'blocked', msg: 'x' }).data,
    ).toEqual({ tab: 't', state: 'blocked' });
    for (const t of Object.values(SIGNAL_TOPICS)) expect(t.content).toEqual([]);
  });

  it('refuse a payload of the wrong shape', () => {
    expect(SIGNAL_TOPICS['agents.working'].schema.safeParse({ count: -1 }).success).toBe(false);
    expect(
      SIGNAL_TOPICS['factcheck.verdict'].schema.safeParse({ check: 'c', verdict: 'maybe' }).success,
    ).toBe(false);
  });
});

const good = {
  id: 'demo.tile',
  name: 'Demo',
  help: 'A tile for the tests.',
  intent: { intent: 'watch', layer: 2, note: 'Docks at the bottom.' },
  sizes: {
    fine: { min: [320, 160], ideal: 'the full width × 280' },
    touch: { min: [360, 200], ideal: 'the full width × 280' },
  },
  givesWay: { order: ['the labels'], never: ['the prompt'] },
  states: { shared: ['rest', 'core-away'], own: ['running'] },
  signals: { emits: ['spend'], uses: 'None', proposed: 'None' },
  attention: { class: 'live', claims: 'Live work while it runs.' },
  motion: ['stream'],
  actions: 'None',
  settings: 'None',
  privacy: { private: 'Stays on this computer.', proAdds: 'None' },
  devices: { tablet: 'None', touch: 'None', pen: 'None' },
  material: { rest: 'A slab.', motion: 'Ink.', performance: 'No light.' },
  gallery: { story: 'demo.tile', widths: [360, 900], worlds: ['day', 'night'], inputs: ['fine'] },
  showcase: { name: 'Demo', what: 'It does a thing.', how: 'It does it well.' },
};

describe('the design contract', () => {
  it('lists the 13 fields in order', () => {
    expect(CONTRACT_FIELDS.map((f) => f.label)).toEqual([
      'Intent and layer',
      'Sizes',
      'What gives way',
      'States',
      'Signals',
      'Attention',
      'Motion',
      'Actions',
      'Settings',
      'Privacy and tier',
      'Devices',
      'Material and motif',
      'Gallery',
    ]);
    // The schema holds the same 13 in the same order, then the tour's 14th and DX5's optional checklist.
    const keys = Object.keys(DesignContract.shape);
    expect(keys.slice(keys.indexOf('intent'))).toEqual([
      ...CONTRACT_FIELDS.map((f) => f.key),
      'showcase',
      'checklist',
    ]);
  });

  it('accepts a whole contract', () => {
    expect(DesignContract.safeParse(good).success).toBe(true);
  });

  it('requires every field: leaving one out fails, naming it', () => {
    for (const key of [...CONTRACT_FIELDS.map((f) => f.key), 'showcase'] as const) {
      const { [key]: _gone, ...rest } = good as Record<string, unknown>;
      const r = DesignContract.safeParse(rest);
      expect(r.success, key).toBe(false);
      if (!r.success) expect(r.error.issues.some((i) => i.path[0] === key)).toBe(true);
    }
  });

  it('wants "None" written: an empty list or an empty string is not None', () => {
    expect(DesignContract.safeParse({ ...good, motion: [] }).success).toBe(false);
    expect(DesignContract.safeParse({ ...good, actions: [] }).success).toBe(false);
    expect(DesignContract.safeParse({ ...good, devices: { ...good.devices, pen: '' } }).success).toBe(false);
    expect(DesignContract.safeParse({ ...good, motion: 'None' }).success).toBe(true);
  });

  it('takes only known attention classes, motion intents and shared states', () => {
    expect(ATTENTION_CLASSES).toEqual(['safety', 'waiting', 'live', 'value', 'pride', 'other']);
    expect(DesignContract.safeParse({ ...good, attention: { class: 'loud', claims: 'x' } }).success).toBe(
      false,
    );
    expect(DesignContract.safeParse({ ...good, motion: ['wobble'] }).success).toBe(false);
    expect(
      DesignContract.safeParse({ ...good, states: { shared: ['rest', 'invented'], own: 'None' } }).success,
    ).toBe(false);
    // An own state may not shadow a shared one.
    expect(DesignContract.safeParse({ ...good, states: { shared: ['rest'], own: ['hover'] } }).success).toBe(
      false,
    );
    expect(MOTION_INTENTS).toHaveLength(10);
  });

  it('keeps the showcase to one line each', () => {
    const long = 'x'.repeat(141);
    expect(DesignContract.safeParse({ ...good, showcase: { ...good.showcase, what: long } }).success).toBe(
      false,
    );
  });

  it('works out the tier from the feature, never from a typed value', () => {
    const c = DesignContract.parse(good);
    expect(tierOf(c)).toBe('free');
    for (const f of PRO_FEATURES) {
      const p = DesignContract.parse({ ...good, showcase: { ...good.showcase, featureId: f } });
      expect(tierOf(p)).toBe('pro');
      expect(showcaseOf(p)).toEqual({
        id: 'demo.tile',
        name: 'Demo',
        what: 'It does a thing.',
        how: 'It does it well.',
        tier: 'pro',
      });
    }
    // A feature that is not in PRO_FEATURES is not a contract at all.
    expect(
      DesignContract.safeParse({ ...good, showcase: { ...good.showcase, featureId: 'free_lunch' } }).success,
    ).toBe(false);
    // There is no `tier` field to type.
    expect(Object.keys(DesignContract.shape)).not.toContain('tier');
  });

  it('lists the states a contract declares, shared first, and maps them to story keys', () => {
    expect(declaredStates(DesignContract.parse(good))).toEqual(['rest', 'core-away', 'running']);
    expect(storyKeyOf('core-away')).toBe('offline');
    expect(storyKeyOf('private-notebook')).toBe('private');
    expect(storyKeyOf('exit-non-zero')).toBe('exitNonZero');
    expect(storyKeyOf('no-key')).toBe('noKey');
    expect(Object.keys(SHARED_STATES).length).toBeGreaterThan(25);
  });
});
