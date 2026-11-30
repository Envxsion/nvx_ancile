/**
 * ------------------------------------------------------------------
 *  Title    |  Tests: a model for every background job (SK1)
 *  Ref      |  SK1
 *  ID       |  core/test
 * ------------------------------------------------------------------
 *  Purpose  |  A choice is stored and used by routing; Automatic
 *           |  follows the tier and says what it picked and why, with
 *           |  the signal layer's evidence when there is some; a
 *           |  choice that cannot be followed never stops the job.
 *  How      |  A real registry over fake models (no key, no call), the
 *           |  real store over memory, and stand-ins for the decision
 *           |  router, the web chain and the signal layer.
 * ------------------------------------------------------------------
 */

import {
  AncileError,
  type DecisionStatus,
  type FactcheckWebStatus,
  type ModelConfig,
  type ModelTier,
  type SignalEvidence,
} from '@nvx/contracts';
import { describe, expect, it } from 'vitest';
import { ModelRegistry } from '../../src/gateway/registry';
import { jobsStatus } from '../../src/jobs/status';
import { JOBS_SETTING, JobModels } from '../../src/jobs/store';
import { MemorySecretStore, SecretBox } from '../../src/secrets';
import { MemorySettings, SETTING } from '../../src/settings';

const chat = (id: string, family: string): ModelConfig => ({
  id,
  provider: 'endpoint-box',
  provider_model: id.split('/')[1] ?? id,
  display_name: id.split('/')[1] ?? id,
  via: 'direct',
  family,
  context_window: 32_000,
  max_output: 4_096,
  capabilities: [],
  price: { input_per_mtok: 1, output_per_mtok: 2 },
  base_url: 'https://api.example.com/v1',
  enabled: true,
});

const TIERS: Record<string, ModelTier> = {
  'box/nano': 'tiny',
  'box/haiku': 'fast',
  'box/sonnet': 'balanced',
  'box/opus': 'best',
  'other/gemma': 'balanced',
};
const MODELS = [
  chat('box/nano', 'nano'),
  chat('box/haiku', 'claude'),
  chat('box/sonnet', 'claude'),
  chat('box/opus', 'claude'),
  chat('other/gemma', 'gemma'),
];

async function build(saved: Record<string, string[]> = {}) {
  const settings = new MemorySettings();
  await settings.set(SETTING.modelTier, TIERS);
  if (Object.keys(saved).length) await settings.set(SETTING.routingChains, saved);
  const registry = new ModelRegistry({
    models: MODELS,
    taskClasses: {
      'chat.default': MODELS.map((m) => m.id),
      utility: {
        chain: [],
        want: { tier: 'fast', floor: 'tiny', needs: [] },
        prefer_different_family: false,
        escalate: false,
      },
      'factcheck.verify': {
        chain: [],
        want: { tier: 'balanced', distinct_family: 'generator', needs: [] },
        prefer_different_family: true,
        escalate: true,
      },
    },
    secrets: new MemorySecretStore(new SecretBox(Buffer.alloc(32, 7).toString('base64'))),
    settings,
    offline: false,
    ollamaTags: async () => [],
  });
  await registry.refresh();
  const jobs = new JobModels(settings);
  await jobs.load();
  return { registry, jobs, settings };
}

const head = (r: ModelRegistry, tc: string, explicit?: string) => r.chain(tc, explicit ?? null)[0]?.id;

describe('the stored choice', () => {
  it('starts as Automatic and keeps only the jobs that were changed', async () => {
    const { jobs, settings } = await build();
    expect(jobs.value('factcheck')).toBe('auto');
    await jobs.set('factcheck', 'tier:best');
    await jobs.set('titles', 'model:box/haiku');
    expect(await settings.get(JOBS_SETTING)).toEqual({ factcheck: 'tier:best', titles: 'model:box/haiku' });
    await jobs.set('factcheck', 'auto');
    expect(await settings.get(JOBS_SETTING)).toEqual({ titles: 'model:box/haiku' });
    await jobs.set('titles', 'auto');
    expect(await settings.get(JOBS_SETTING)).toBeUndefined();
  });

  it('is read again from the saved copy, unchanged', async () => {
    const { jobs, settings } = await build();
    await jobs.set('memory', 'tier:tiny');
    await jobs.set('web', 'route:google');
    const again = new JobModels(settings);
    await again.load();
    expect(again.value('memory')).toBe('tier:tiny');
    expect(again.route('web')).toBe('google');
  });

  it('refuses a choice the job does not take, and says what it takes', async () => {
    const { jobs } = await build();
    for (const [job, value] of [
      ['factcheck', 'route:google'],
      ['triage', 'tier:fast'],
      ['web', 'model:box/haiku'],
      ['titles', 'tier:huge'],
      ['titles', 'whatever'],
    ] as const) {
      const err = await jobs.set(job, value).then(
        () => null,
        (e: unknown) => e,
      );
      expect(err, `${job} ${value}`).toBeInstanceOf(AncileError);
      expect((err as AncileError).code).toBe('jobs.bad_choice');
      expect((err as AncileError).hint).toMatch(/Choose Automatic/);
    }
    const unknown = await jobs.set('nope', 'auto').then(
      () => null,
      (e: unknown) => e,
    );
    expect((unknown as AncileError).code).toBe('jobs.unknown');
  });

  it('reads a damaged saved copy as Automatic, so no job stops for it', async () => {
    const { settings } = await build();
    await settings.set(JOBS_SETTING, { factcheck: 'tier:huge', titles: 7, web: 'tier:fast' });
    const jobs = new JobModels(settings);
    await jobs.load();
    expect(jobs.value('factcheck')).toBe('auto');
    expect(jobs.value('web')).toBe('auto');
    await settings.set(JOBS_SETTING, 'not a document');
    await jobs.load();
    expect(jobs.value('titles')).toBe('auto');
  });
});

describe('routing reads the choice', () => {
  it('leaves Automatic exactly as it was', async () => {
    const { registry, jobs } = await build();
    const before = registry.chain('utility.title').map((m) => m.id);
    registry.setJobChoices(jobs);
    expect(registry.chain('utility.title').map((m) => m.id)).toEqual(before);
    expect(before[0]).toBe('box/haiku');
    expect(registry.chain('utility.memory').map((m) => m.id)).toEqual(before);
  });

  it('aims a job at the tier chosen, and uses the stored choice for that job only', async () => {
    const { registry, jobs } = await build();
    registry.setJobChoices(jobs);
    await jobs.set('titles', 'tier:best');
    expect(head(registry, 'utility.title')).toBe('box/opus');
    await jobs.set('titles', 'tier:tiny');
    expect(head(registry, 'utility.title')).toBe('box/nano');
    // Memory learning and the plain utility class are not the titles job.
    expect(head(registry, 'utility.memory')).toBe('box/haiku');
    expect(head(registry, 'utility')).toBe('box/haiku');
  });

  it('uses the model chosen first, and Automatic when that model is not ready', async () => {
    const { registry, jobs } = await build();
    registry.setJobChoices(jobs);
    await jobs.set('memory', 'model:box/sonnet');
    expect(head(registry, 'utility.memory')).toBe('box/sonnet');
    await jobs.set('memory', 'model:box/removed');
    expect(head(registry, 'utility.memory')).toBe('box/haiku');
  });

  it('gives the search bar (Ctrl+K) its own model, leaving the other helpers alone', async () => {
    const { registry, jobs } = await build();
    registry.setJobChoices(jobs);
    expect(head(registry, 'utility.keystone')).toBe('box/haiku');
    await jobs.set('search', 'model:box/opus');
    expect(head(registry, 'utility.keystone')).toBe('box/opus');
    await jobs.set('search', 'tier:balanced');
    expect(head(registry, 'utility.keystone')).toBe('box/sonnet');
    expect(head(registry, 'utility.title')).toBe('box/haiku');
    expect(head(registry, 'utility')).toBe('box/haiku');
  });

  it('lets the pick made for one call win over the job', async () => {
    const { registry, jobs } = await build();
    registry.setJobChoices(jobs);
    await jobs.set('titles', 'model:box/sonnet');
    expect(head(registry, 'utility.title', 'box/nano')).toBe('box/nano');
  });

  it('moves the whole ladder of a fact check, keeping its shape', async () => {
    const { registry, jobs } = await build();
    registry.setJobChoices(jobs);
    const ask = (tier: ModelTier) =>
      registry.resolveWant(
        { tier, distinct_family: 'generator', needs: [] },
        { generatorFamily: 'claude' },
        { task: 'factcheck.verify' },
      ).chain[0]?.id;
    // Automatic: Standard from another family than the writer.
    expect(ask('balanced')).toBe('other/gemma');
    await jobs.set('factcheck', 'tier:best');
    // One tier above everywhere: a claim that was Standard is now checked at the top.
    expect(ask('balanced')).toBe('box/opus');
    await jobs.set('factcheck', 'tier:fast');
    expect(ask('balanced')).toBe('box/haiku');
    expect(ask('tiny')).toBe('box/nano');
    await jobs.set('factcheck', 'model:box/sonnet');
    expect(ask('balanced')).toBe('box/sonnet');
  });
});

describe('an install from before this change (0.2)', () => {
  it('has no saved job choices, so every job is Automatic', async () => {
    const { jobs } = await build();
    for (const j of ['factcheck', 'titles', 'memory', 'triage', 'web'] as const)
      expect(jobs.value(j)).toBe('auto');
  });

  it('keeps the order saved for the helper class, which Automatic follows for titles and memory', async () => {
    // Routing used to be the only place this was chosen: Settings › Models › Fallback chain per task, Utility.
    const { registry, jobs } = await build({ utility: ['box/sonnet', 'box/haiku'] });
    registry.setJobChoices(jobs);
    expect(head(registry, 'utility.title')).toBe('box/sonnet');
    expect(head(registry, 'utility.memory')).toBe('box/sonnet');
    // A job choice made now is the newer, narrower word and wins for that job only.
    await jobs.set('titles', 'model:box/nano');
    expect(head(registry, 'utility.title')).toBe('box/nano');
    expect(head(registry, 'utility.memory')).toBe('box/sonnet');
  });
});

describe('what a job uses now, and why', () => {
  const noDecisions = { status: async () => ({ routes: [], settings: {} }) as unknown as DecisionStatus };
  const noWeb = { describe: async () => ({ routes: [] }) as unknown as FactcheckWebStatus };
  const evidence =
    (line: string | null) =>
    (i: { modelId: string }): SignalEvidence | null =>
      line
        ? ({
            subject: i.modelId,
            task: 'utility',
            rate: 0.94,
            sample: 31,
            scope: 'everywhere',
            basis: 'evidence',
            line,
          } as SignalEvidence)
        : null;

  async function status(choose: (j: JobModels) => Promise<void>, line: string | null = null) {
    const { registry, jobs } = await build();
    registry.setJobChoices(jobs);
    await choose(jobs);
    return jobsStatus({
      store: jobs,
      registry,
      evidence: evidence(line),
      decisions: noDecisions,
      web: noWeb,
    });
  }
  const row = (s: Awaited<ReturnType<typeof status>>, id: string) => s.jobs.find((j) => j.id === id)?.use;

  it('names the model Automatic picks, its tier and what it aims at', async () => {
    const s = await status(async () => undefined);
    expect(row(s, 'memory')).toMatchObject({
      id: 'box/haiku',
      tier: 'small',
      fell_back: false,
      evidence: null,
    });
    expect(row(s, 'memory')?.line).toBe('Automatic aims at a small model. Right now: haiku, a small model.');
    expect(row(s, 'factcheck')?.line).toMatch(
      /^Automatic aims at a standard model from another family than the writer\. Right now: /,
    );
  });

  it('adds the signal layer’s evidence line when there is some', async () => {
    const s = await status(
      async () => undefined,
      'Chosen because it passed 94% of checks on fact checks (31 answers).',
    );
    expect(row(s, 'memory')?.evidence).toBe(
      'Chosen because it passed 94% of checks on fact checks (31 answers).',
    );
    expect(row(s, 'triage')?.evidence).toBeNull();
  });

  it('says Automatic names threads from the first words, with no model, until one is chosen', async () => {
    const s = await status(async () => undefined);
    expect(row(s, 'titles')).toMatchObject({ id: null, name: null });
    expect(row(s, 'titles')?.line).toMatch(/first words/);
    const t = await status((j) => j.set('titles', 'tier:fast'));
    expect(row(t, 'titles')?.id).toBe('box/haiku');
  });

  it('says a tier or a model was chosen by you', async () => {
    const t = await status((j) => j.set('memory', 'tier:best'));
    expect(row(t, 'memory')?.line).toBe('You chose frontier models. Right now: opus, a frontier model.');
    const m = await status((j) => j.set('memory', 'model:box/sonnet'));
    expect(row(m, 'memory')).toMatchObject({ id: 'box/sonnet', fell_back: false });
    expect(row(m, 'memory')?.line).toBe('You chose sonnet, a standard model.');
  });

  it('says when the chosen model is not ready and what is used until it is', async () => {
    const s = await status((j) => j.set('memory', 'model:box/removed'));
    expect(row(s, 'memory')).toMatchObject({ id: 'box/haiku', fell_back: true });
    expect(row(s, 'memory')?.line).toBe(
      'box/removed is not ready, so Automatic is used until it is: haiku, a small model.',
    );
    expect(s.options.memory[0]).toMatchObject({ id: 'box/removed', ready: false });
  });

  it('offers every ready model, strongest first, and the routes for the other jobs', async () => {
    const s = await status(async () => undefined);
    expect(s.options.factcheck.map((o) => o.id)).toEqual([
      'box/opus',
      'other/gemma',
      'box/sonnet',
      'box/haiku',
      'box/nano',
    ]);
    expect(s.options.triage).toEqual([]);
    expect(s.jobs.map((j) => j.id)).toEqual(['search', 'factcheck', 'titles', 'memory', 'triage', 'web']);
    expect(s.options.search.map((o) => o.id)).toEqual(s.options.factcheck.map((o) => o.id));
  });

  it('names a route chosen for decisions or the web, and when it is not ready', async () => {
    const { registry, jobs } = await build();
    registry.setJobChoices(jobs);
    await jobs.set('triage', 'route:local_jev');
    await jobs.set('web', 'route:google');
    const decisions = {
      status: async () =>
        ({
          routes: [
            {
              id: 'local_jev',
              label: 'Jev on this computer',
              state: 'not_connected',
              reason: 'Set the address of a decision server below.',
            },
            { id: 'cf_clef_flash', label: 'Clef-flash', state: 'ready', reason: null },
          ],
        }) as unknown as DecisionStatus,
    };
    const web = {
      describe: async () =>
        ({
          routes: [
            { id: 'searxng', label: 'SearXNG', state: 'ready', reason: null },
            { id: 'google', label: 'Gemini with Google Search', state: 'ready', reason: null },
          ],
        }) as unknown as FactcheckWebStatus,
    };
    const s = await jobsStatus({ store: jobs, registry, evidence: evidence(null), decisions, web });
    expect(row(s, 'triage')).toMatchObject({ id: null, fell_back: true });
    expect(row(s, 'triage')?.line).toBe(
      'Jev on this computer is not ready (Set the address of a decision server below), so Automatic is used until it is.',
    );
    expect(row(s, 'web')).toMatchObject({ id: 'google', fell_back: false });
    expect(row(s, 'web')?.line).toBe('After your search layer, Gemini with Google Search is tried first.');
    // The search layer itself is not a route to pin.
    expect(s.options.web.map((o) => o.id)).toEqual(['google']);
    expect(s.options.triage.map((o) => o.id)).toEqual(['local_jev', 'cf_clef_flash']);
  });
});
