/**
 * FR1: the free catalogue, asked through its routes the way the Cockpit asks.
 * Every answer here is a hand-recorded fixture; nothing touches the network.
 */
import { FreeCatalogueReport } from '@nvx/contracts';
import { describe, expect, it } from 'vitest';
import { modelsDevResellers } from './fixtures';
import { freeWorld, MODELS_DEV_URL } from './world';

const LLAMA = 'openrouter/meta-llama/llama-3.3-70b-instruct:free';

describe('the daily check', () => {
  it('reads OpenRouter and models.dev and answers the contract', async () => {
    const w = await freeWorld();
    const report = await w.check();
    FreeCatalogueReport.parse(report);
    expect(w.calls).toEqual(['https://openrouter.ai/api/v1/models', MODELS_DEV_URL]);
    expect(report.check.ok).toBe(true);
    expect(report.check.sources.map((s) => [s.source, s.ok])).toEqual([
      ['openrouter', true],
      ['models_dev', true],
    ]);
  });

  it('lists a model OpenRouter prices at zero, with its limits, window, terms and dates', async () => {
    const w = await freeWorld();
    await w.check();
    const o = w.offer(LLAMA);
    expect(o).toBeDefined();
    expect(o?.kind).toBe('model');
    expect(o?.provider_name).toBe('OpenRouter');
    expect(o?.status).toBe('usable');
    // The limits OpenRouter documents for :free models.
    expect(o?.limits.requests_per_minute).toBe(20);
    expect(o?.limits.requests_per_day).toBe(50);
    // The free variant's own window (the provider's answer), not models.dev's 131,072.
    expect(o?.context_window).toBe(65_536);
    // OpenRouter's terms depend on who serves the model: nothing confirms one, so unknown.
    expect(o?.data_terms).toBe('unknown');
    expect(o?.terms_source).toContain('openrouter.ai/docs');
    expect(o?.first_seen).toBe('2026-11-22T00:30:00.000Z');
    expect(o?.last_seen).toBe('2026-11-22T00:30:00.000Z');
    expect(o?.stealth).toBe(false);
    expect(o?.own_score).toBeNull();
    // Both sources said so, and one of them is the provider's own list.
    expect(o?.claims.map((c) => [c.source, c.own])).toEqual([
      ['openrouter', true],
      ['models_dev', false],
    ]);
  });

  it('keeps the date an offer is known to end', async () => {
    const w = await freeWorld();
    await w.check();
    expect(w.offer('openrouter/qwen/qwen3-coder:free')?.end).toEqual({
      kind: 'known',
      at: '2026-12-15',
      note: null,
    });
    expect(w.offer(LLAMA)?.end.kind).toBe('unknown');
  });

  it("lists the providers' official free tiers from the table, each with its link and the day it was read", async () => {
    const w = await freeWorld();
    const r = await w.check();
    const groq = w.offer('groq/tier:free-plan');
    expect(groq?.kind).toBe('tier');
    expect(groq?.status).toBe('usable');
    expect(groq?.data_terms).toBe('kept_30_days');
    expect(groq?.terms_source).toBe('https://console.groq.com/docs/your-data');
    expect(groq?.source_url).toMatch(/^https:\/\//);
    expect(groq?.source_read).toBe('2026-10-20');
    expect(w.offer('cloudflare/tier:free-plan')?.data_terms).toBe('zero_retention');
    expect(w.offer('google/tier:free-plan')?.data_terms).toBe('human_review');
    expect(w.offer('mistral/tier:free-plan')?.data_terms).toBe('may_train');
    // Where our material does not confirm the terms, the badge says unknown.
    expect(w.offer('cerebras/tier:free-plan')?.data_terms).toBe('unknown');
    expect(w.offer('cohere/tier:free-plan')?.limits.requests_per_month).toBe(1_000);
    expect(w.offer('qwen/tier:free-plan')?.end.kind).toBe('expected');
    // Every tier names where it was read.
    for (const o of r.offers.filter((x) => x.kind === 'tier')) {
      expect(o.source_url, o.id).toMatch(/^https:\/\//);
      expect(o.source_read, o.id).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }
  });

  it('shows models on this computer and plans you already pay for as included', async () => {
    const w = await freeWorld();
    await w.check();
    const local = w.offer('local/ollama/llama3.2');
    expect(local?.kind).toBe('local');
    expect(local?.status).toBe('usable');
    expect(local?.data_terms).toBe('zero_retention');
    expect(local?.context_window).toBe(131_072);
    const plan = w.offer('plan/claude.plan');
    expect(plan?.kind).toBe('plan');
    expect(plan?.status).toBe('usable');
    expect(plan?.limits.note).toMatch(/within/i);
  });

  it('sends nothing when the person has turned the check off', async () => {
    const w = await freeWorld();
    const off = await w.call('PUT', '/free/settings', { check: false });
    expect(off.status).toBe(200);
    expect(off.body.settings.check).toBe(false);
    const r = await w.call('POST', '/free/check', {});
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe('free.check_off');
    expect(r.body.error.hint).toBeTruthy();
    expect(w.calls).toEqual([]);
  });

  it('does not read twice for two presses at once', async () => {
    const w = await freeWorld();
    const [a, b] = await Promise.all([w.call('POST', '/free/check', {}), w.call('POST', '/free/check', {})]);
    expect([a.status, b.status].sort()).toEqual([200, 429]);
    expect(w.calls).toHaveLength(2);
  });

  it('asks again no sooner than a minute', async () => {
    const w = await freeWorld();
    await w.check();
    const again = await w.call('POST', '/free/check', {});
    expect(again.status).toBe(429);
    expect(again.body.error.code).toBe('free.check_too_soon');
    w.clock.advance(61_000);
    expect((await w.call('POST', '/free/check', {})).status).toBe(200);
  });
});

describe('safety rules', () => {
  it('leaves out a :free id that has a price, and a router with no fixed price', async () => {
    const w = await freeWorld();
    const r = await w.check();
    expect(w.offer('openrouter/acme/odd-model:free')).toBeUndefined();
    expect(w.offer('openrouter/openrouter/auto')).toBeUndefined();
    expect(w.offer('openrouter/anthropic/claude-sonnet-5')).toBeUndefined();
    expect(r.check.skipped).toContainEqual({ id: 'openrouter/acme/odd-model:free', why: 'priced' });
  });

  it("never uses an offer that only works inside another company's app", async () => {
    const w = await freeWorld();
    const r = await w.check();
    expect(w.offer('opencode/big-pickle')).toBeUndefined();
    expect(r.check.skipped).toContainEqual({ id: 'opencode/big-pickle', why: 'app_only' });
  });

  describe("the live file's other zero-cost entries", () => {
    const withResellers = async () => {
      const w = await freeWorld();
      w.answers.dev = { ...(w.answers.dev as object), ...modelsDevResellers() };
      const r = await w.check();
      return { w, r };
    };

    it('never shows a paid plan as a free offer, and says why it left it out', async () => {
      const { w, r } = await withResellers();
      for (const id of [
        'alibaba-token-plan',
        'zai-coding-plan',
        'kimi-code-plan-global',
        'xiaomi-token-plan-sgp',
        'some-coder',
      ]) {
        expect(
          r.offers.find((o) => o.provider === id),
          id,
        ).toBeUndefined();
        expect(r.check.skipped, id).toContainEqual({ id, why: 'paid_plan' });
      }
      // The real Z.ai free offers are untouched by its coding plan sitting beside them.
      expect(w.offer('zai/glm-4.7-flash')?.status).toBe('usable');
    });

    it('never uses GitLab Duo, which only works inside GitLab', async () => {
      const { w, r } = await withResellers();
      expect(r.offers.some((o) => o.provider === 'gitlab')).toBe(false);
      expect(r.check.skipped).toContainEqual({ id: 'gitlab/duo-chat-sonnet', why: 'app_only' });
      expect(w.offer('gitlab/duo-chat-sonnet')).toBeUndefined();
    });

    it('leaves a local runtime to the local source, and is not fooled by a name that only starts like one', async () => {
      const { r } = await withResellers();
      expect(r.offers.some((o) => o.provider === 'lmstudio' || o.provider === 'atomic-chat')).toBe(false);
      expect(r.check.skipped).toContainEqual({ id: 'lmstudio', why: 'local_runtime' });
      expect(r.check.skipped).toContainEqual({ id: 'atomic-chat', why: 'local_runtime' });
      // A cloud address with "localhost" in it is an ordinary provider: one source, so it waits.
      expect(r.offers.find((o) => o.id === 'localhost-cloud/free-1')?.status).toBe('unconfirmed');
    });

    it('names a left-out provider once, not once for each of its models', async () => {
      const { r } = await withResellers();
      expect(r.check.skipped.filter((s) => s.id === 'zai-coding-plan')).toHaveLength(1);
    });
  });

  it("does not take the registry's word when the provider's own list prices the model", async () => {
    const w = await freeWorld();
    w.answers.dev = {
      ...(w.answers.dev as object),
      groq: {
        id: 'groq',
        name: 'Groq',
        models: {
          'llama-3.1-8b-instant': {
            id: 'llama-3.1-8b-instant',
            name: 'Llama 3.1 8B Instant',
            cost: { input: 0, output: 0 },
            limit: { context: 131_072, output: 8_192 },
          },
        },
      },
    };
    const r = await w.check();
    expect(w.offer('groq/llama-3.1-8b-instant')).toBeUndefined();
    expect(r.check.skipped).toContainEqual({ id: 'groq/llama-3.1-8b-instant', why: 'provider_prices_it' });
  });

  it("lets OpenRouter's own list decide over models.dev for OpenRouter models", async () => {
    const w = await freeWorld();
    const r = await w.check();
    // models.dev still lists it as free; OpenRouter no longer lists it at all.
    expect(w.offer('openrouter/old/retired-model:free')).toBeUndefined();
    expect(r.check.skipped).toContainEqual({
      id: 'openrouter/old/retired-model:free',
      why: 'not_listed_by_provider',
    });
  });

  it("is usable when the provider's own page names it, even if the registry is silent", async () => {
    const w = await freeWorld();
    await w.check();
    const o = w.offer('zai/glm-4.7-flash');
    expect(o?.status).toBe('usable');
    expect(o?.claims.map((c) => c.source).sort()).toEqual(['models_dev', 'provider_table']);
    // And the paid one is not an offer.
    expect(w.offer('zai/glm-5.3')).toBeUndefined();
  });

  it('holds back an offer only the registry calls free', async () => {
    const w = await freeWorld();
    await w.check();
    const o = w.offer('aihubmix/coding-glm-5.1-free');
    expect(o?.status).toBe('unconfirmed');
    expect(o?.status_reason).toMatch(/models\.dev/);
    expect(o?.status_reason).toMatch(/second source|provider/i);
    expect(o?.claims).toHaveLength(1);
  });

  it("quarantines a model whose name imitates another maker's", async () => {
    const w = await freeWorld();
    await w.check();
    const viaGateway = w.offer('openrouter/shady/claude-sonnet-5-free:free');
    expect(viaGateway?.status).toBe('quarantined');
    expect(viaGateway?.status_reason).toMatch(/Anthropic/);
    const direct = w.offer('acme/claude-sonnet-5');
    expect(direct?.status).toBe('quarantined');
    // A real maker on a gateway is not an imitation.
    w.answers.openrouter = {
      data: [
        {
          id: 'anthropic/claude-sonnet-5:free',
          name: 'Anthropic: Claude Sonnet 5 (free)',
          context_length: 200_000,
          pricing: { prompt: '0', completion: '0' },
        },
      ],
    };
    w.clock.advance(61_000);
    await w.check();
    expect(w.offer('openrouter/anthropic/claude-sonnet-5:free')?.status).toBe('usable');
  });

  it('marks a cloaked model as stealth', async () => {
    const w = await freeWorld();
    await w.check();
    const o = w.offer('openrouter/openrouter/horizon-beta');
    expect(o?.stealth).toBe(true);
    expect(o?.data_terms).toBe('unknown');
    expect(o?.status).toBe('usable');
    expect(w.offer(LLAMA)?.stealth).toBe(false);
  });

  it('never offers a stealth model, or any cloud offer, to a private notebook', async () => {
    const w = await freeWorld();
    await w.check();
    const open = await w.list('nb_open');
    const priv = await w.list('nb_private');
    const none = await w.list();
    expect(none.offers.every((o) => o.here === null)).toBe(true);
    const hereOf = (r: typeof priv, id: string) => r.offers.find((o) => o.id === id)?.here;
    expect(hereOf(open, LLAMA)).toEqual({ ok: true, reason: null });
    expect(hereOf(priv, 'openrouter/openrouter/horizon-beta')?.ok).toBe(false);
    expect(hereOf(priv, 'openrouter/openrouter/horizon-beta')?.reason).toMatch(/no named owner/i);
    expect(hereOf(priv, LLAMA)?.ok).toBe(false);
    expect(hereOf(priv, LLAMA)?.reason).toMatch(/this computer/i);
    expect(hereOf(priv, 'local/ollama/llama3.2')).toEqual({ ok: true, reason: null });
    // The paused, quarantined and unconfirmed are not usable anywhere.
    expect(hereOf(open, 'acme/claude-sonnet-5')?.ok).toBe(false);
    expect(hereOf(open, 'aihubmix/coding-glm-5.1-free')?.ok).toBe(false);
  });
});

describe('terms and limits that change', () => {
  it('pauses an offer whose terms got worse, until the person looks', async () => {
    const w = await freeWorld();
    await w.check();
    expect(w.offer('groq/tier:free-plan')?.status).toBe('usable');
    // Next day the table says Groq may train on it.
    w.tiers = w.tiers.map((t) => (t.provider === 'groq' ? { ...t, data_terms: 'may_train' as const } : t));
    w.clock.advance(24 * 3_600_000);
    await w.check();
    const paused = w.offer('groq/tier:free-plan');
    expect(paused?.status).toBe('paused');
    expect(paused?.status_reason).toMatch(/Kept up to 30 days/);
    expect(paused?.status_reason).toMatch(/May train/);
    expect(paused?.paused_since).toBe('2026-11-23T00:30:00.000Z');
    expect(paused?.here).toBeNull();
    // It stays paused on the next check too.
    w.clock.advance(24 * 3_600_000);
    await w.check();
    expect(w.offer('groq/tier:free-plan')?.status).toBe('paused');
    // Looking resumes it, with the new terms shown.
    const look = await w.call('POST', '/free/look', { id: 'groq/tier:free-plan' });
    expect(look.status).toBe(200);
    expect(look.body.status).toBe('usable');
    expect(look.body.data_terms).toBe('may_train');
    await w.list();
    expect(w.offer('groq/tier:free-plan')?.status).toBe('usable');
  });

  it('pauses an offer whose limit got tighter', async () => {
    const w = await freeWorld();
    await w.check();
    w.tiers = w.tiers.map((t) =>
      t.provider === 'openrouter' ? { ...t, limits: { ...t.limits, requests_per_day: 20 } } : t,
    );
    w.clock.advance(24 * 3_600_000);
    await w.check();
    const o = w.offer(LLAMA);
    expect(o?.status).toBe('paused');
    expect(o?.status_reason).toMatch(/limit/i);
  });

  it('refuses a look at an offer that is not paused', async () => {
    const w = await freeWorld();
    await w.check();
    const r = await w.call('POST', '/free/look', { id: LLAMA });
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe('free.look_not_needed');
    const missing = await w.call('POST', '/free/look', { id: 'nope/none' });
    expect(missing.status).toBe(404);
    // Quarantine is not something to look past.
    const q = await w.call('POST', '/free/look', { id: 'acme/claude-sonnet-5' });
    expect(q.status).toBe(409);
  });

  it('keeps first seen, and marks an offer that is no longer listed as gone', async () => {
    const w = await freeWorld();
    await w.check();
    const first = w.offer('openrouter/qwen/qwen3-coder:free')?.first_seen;
    w.answers.openrouter = {
      data: (w.answers.openrouter as { data: { id: string }[] }).data.filter(
        (m) => m.id !== 'qwen/qwen3-coder:free',
      ),
    };
    w.clock.advance(24 * 3_600_000);
    await w.check();
    const gone = w.offer('openrouter/qwen/qwen3-coder:free');
    expect(gone?.status).toBe('gone');
    expect(gone?.first_seen).toBe(first);
    expect(gone?.last_seen).toBe('2026-11-22T00:30:00.000Z');
    // It is back the day after: the same first seen, a new last seen.
    w.answers.openrouter = (await import('./fixtures')).openRouterList();
    w.clock.advance(24 * 3_600_000);
    await w.check();
    const back = w.offer('openrouter/qwen/qwen3-coder:free');
    expect(back?.status).toBe('usable');
    expect(back?.first_seen).toBe(first);
    expect(back?.last_seen).toBe('2026-11-24T00:30:00.000Z');
  });
});

describe('a source that fails', () => {
  it('reports it, keeps what it knew, and does not call offers gone because a source was down', async () => {
    const w = await freeWorld();
    await w.check();
    w.answers.openrouterFails = 503;
    w.answers.devFails = 500;
    w.clock.advance(24 * 3_600_000);
    const r = await w.check();
    expect(r.check.ok).toBe(false);
    expect(r.check.sources.every((s) => !s.ok)).toBe(true);
    expect(r.check.sources[0]?.error_code).toBe('models.list_unavailable');
    expect(r.check.next_at).toBeTruthy();
    expect(w.offer(LLAMA)?.status).toBe('usable');
    expect(r.offers.some((o) => o.status === 'gone')).toBe(false);
  });

  it('still uses OpenRouter when models.dev is down, and says so', async () => {
    const w = await freeWorld();
    w.answers.devFails = 503;
    const r = await w.check();
    expect(r.check.sources.find((s) => s.source === 'models_dev')?.ok).toBe(false);
    expect(w.offer(LLAMA)?.status).toBe('usable');
    expect(w.offer(LLAMA)?.claims.map((c) => c.source)).toEqual(['openrouter']);
    // The registry's model from the table stays, but it has lost the second claim.
    expect(w.offer('aihubmix/coding-glm-5.1-free')).toBeUndefined();
  });

  it('refuses a models.dev answer that is not the shape it should be', async () => {
    const w = await freeWorld();
    w.answers.dev = ['not', 'an', 'object'];
    const r = await w.check();
    const dev = r.check.sources.find((s) => s.source === 'models_dev');
    expect(dev?.ok).toBe(false);
    expect(dev?.error_code).toBeTruthy();
    expect(w.offer(LLAMA)?.status).toBe('usable');
  });
});

describe('who may change it', () => {
  it('reading the list is open, and every change to it is the paired browser’s alone', async () => {
    const { accessFor } = await import('../../src/http/localAuth');
    expect(accessFor('GET', '/free/offers')).toBe('any');
    expect(accessFor('POST', '/free/check')).toBe('session');
    expect(accessFor('PUT', '/free/settings')).toBe('session');
    expect(accessFor('POST', '/free/look')).toBe('session');
  });
});
