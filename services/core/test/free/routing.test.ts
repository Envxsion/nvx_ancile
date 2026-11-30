/**
 * FR1b item 1: routing reads the free catalogue. Every test asks the way a turn does, through
 * registry.route() with the real fabric and the real catalogue; every catalogue answer is a
 * hand-recorded fixture and nothing touches the network.
 */
import { describe, expect, it } from 'vitest';
import { GPT, HORIZON, LLAMA, OLLAMA, QWEN, routingWorld, SHADY, SONNET, UNLISTED } from './routing-world';

const tighten = (w: Awaited<ReturnType<typeof routingWorld>>) => {
  w.free.tiers = w.free.tiers.map((t) =>
    t.provider === 'openrouter' ? { ...t, limits: { ...t.limits, requests_per_day: 20 } } : t,
  );
};

describe('routing takes only the catalogue’s usable offers', () => {
  it('keeps a usable free offer in the chain, in the place routing gave it', async () => {
    const w = await routingWorld();
    expect(w.free.offer(`openrouter/${LLAMA.provider_model}`)?.status).toBe('usable');
    expect(w.chain()).toEqual([LLAMA.id, QWEN.id, HORIZON.id, SONNET.id, GPT.id, OLLAMA.id]);
  });

  it('leaves out an offer the catalogue quarantined, and says nothing about a model it never judged', async () => {
    const w = await routingWorld();
    expect(w.free.offer(`openrouter/${SHADY.provider_model}`)?.status).toBe('quarantined');
    const chain = w.chain();
    expect(chain).not.toContain(SHADY.id);
    // A paid model and a model on this computer are not the catalogue's to judge.
    expect(chain).toContain(SONNET.id);
    expect(chain).toContain(OLLAMA.id);
  });

  it('leaves out an offer the check paused, and the seam says so when it was the first choice', async () => {
    const w = await routingWorld();
    tighten(w);
    w.free.clock.advance(24 * 3_600_000);
    await w.free.check();
    expect(w.free.offer(`openrouter/${LLAMA.provider_model}`)?.status).toBe('paused');
    await w.fabric.refresh(true);
    const r = w.registry.route('chat.default', null, {});
    expect(r.chain.map((m) => m.id)).not.toContain(LLAMA.id);
    expect(r.chain.map((m) => m.id)).not.toContain(QWEN.id);
    const seam = r.seams.find((s) => s.cause === 'free_offer');
    expect(seam?.words).toMatch(/Llama 3\.3 70B \(free\)/);
    expect(seam?.words).toMatch(/free offer/i);
    expect(seam?.words).toMatch(/limit/i);
    // The person looked: it comes back.
    await w.free.call('POST', '/free/look', { id: `openrouter/${LLAMA.provider_model}` });
    await w.fabric.refresh(true);
    expect(w.chain()).toContain(LLAMA.id);
  });

  it('leaves out an offer that is gone', async () => {
    const w = await routingWorld();
    const list = w.free.answers.openrouter as { data: { id: string }[] };
    w.free.answers.openrouter = { data: list.data.filter((m) => m.id !== LLAMA.provider_model) };
    w.free.clock.advance(24 * 3_600_000);
    await w.free.check();
    expect(w.free.offer(`openrouter/${LLAMA.provider_model}`)?.status).toBe('gone');
    await w.fabric.refresh(true);
    expect(w.chain()).not.toContain(LLAMA.id);
    expect(w.chain()).toContain(QWEN.id);
  });

  it('leaves out an id that says free when a completed check never listed it', async () => {
    const w = await routingWorld({ models: [UNLISTED, LLAMA, SONNET] });
    expect(w.chain()).toEqual([LLAMA.id, SONNET.id]);
  });

  it('judges nothing before the first check has run: routing stays as it was', async () => {
    const w = await routingWorld({ checked: false, models: [SHADY, UNLISTED, LLAMA, SONNET] });
    expect(w.chain()).toEqual([SHADY.id, UNLISTED.id, LLAMA.id, SONNET.id]);
  });

  it('leaves out an offer whose free window is smaller than the request needs', async () => {
    const w = await routingWorld();
    const chain = w.chain('chat.default', { ctxTokens: 100_000 });
    // The free variant holds 65,536 tokens, however large the model's paid window is.
    expect(chain).not.toContain(LLAMA.id);
    expect(chain).not.toContain(QWEN.id);
    expect(chain).toContain(SONNET.id);
    expect(w.chain('chat.default', { ctxTokens: 30_000 })).toContain(LLAMA.id);
  });
});

describe('a private notebook', () => {
  it('gets no cloud offer and no stealth model', async () => {
    const w = await routingWorld();
    expect(w.chain('chat.default', { local: true })).toEqual([OLLAMA.id]);
    const priv = { private: true };
    const llama = w.source.verdict(LLAMA, priv);
    expect(llama?.ok).toBe(false);
    expect(llama?.why).toMatch(/this computer/i);
    const stealth = w.source.verdict(HORIZON, priv);
    expect(stealth?.ok).toBe(false);
    expect(stealth?.why).toMatch(/no named owner/i);
  });

  it('is judged for the notebook of the request: the same offer is usable in an open notebook', async () => {
    const w = await routingWorld();
    expect(w.source.verdict(LLAMA, { private: false })?.ok).toBe(true);
    expect(w.source.verdict(HORIZON, { private: false })?.ok).toBe(true);
    expect(w.source.verdict(LLAMA, { private: true })?.ok).toBe(false);
  });

  it('keeps a model on this computer out of the catalogue’s judgement', async () => {
    const w = await routingWorld();
    expect(w.source.verdict(OLLAMA, { private: true })).toBeNull();
    expect(w.source.verdict(SONNET, { private: false })).toBeNull();
  });
});

describe('what the reader hands to routing', () => {
  it('carries the offer’s limits and the free variant’s window', async () => {
    const w = await routingWorld();
    const v = w.source.verdict(LLAMA, { private: false });
    expect(v?.ok).toBe(true);
    const offer = v?.offer;
    expect(offer?.limits.requests_per_day).toBe(50);
    expect(offer?.context_window).toBe(65_536);
    expect(offer?.status).toBe('usable');
  });
});
