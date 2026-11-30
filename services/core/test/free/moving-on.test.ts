/**
 * FR1b item 2: an offer that answers "gone" or "out of quota" in the middle of a turn is marked for the
 * catalogue's next check and the request moves on to the next source in the chain, once, with the seam
 * shown the way every fallback is. Every test runs a real Gateway over a scripted client; nothing touches
 * the network.
 */
import type { ModelConfig } from '@nvx/contracts';
import { CircuitBreaker, ClassifiedError, instantClock } from '@nvx/resilience';
import { describe, expect, it } from 'vitest';
import { Gateway } from '../../src/gateway/gateway';
import type { GatewayEvent, ModelClient, StreamChunk } from '../../src/gateway/types';
import { LLAMA, QWEN, routingWorld, SONNET } from './routing-world';

const answer = (text: string): StreamChunk[] => [
  { type: 'text', delta: text },
  { type: 'finish', finishReason: 'stop', usage: { inputTokens: 5, outputTokens: 3 } },
];

/** A client that answers or throws as the test scripts it, and remembers who it was asked. */
class Scripted implements ModelClient {
  asked: string[] = [];
  constructor(private readonly script: Record<string, () => StreamChunk[] | Error>) {}
  stream(model: ModelConfig): AsyncIterable<StreamChunk> {
    this.asked.push(model.id);
    const step = this.script[model.id];
    return (async function* () {
      const r = step ? step() : answer(`${model.id} answered`);
      if (r instanceof Error) throw r;
      for (const c of r) yield c;
    })();
  }
}

async function run(
  w: Awaited<ReturnType<typeof routingWorld>>,
  client: Scripted,
  chain?: ModelConfig[],
  signal = new AbortController().signal,
) {
  const gw = new Gateway({
    client,
    breaker: new CircuitBreaker({ clock: instantClock() }),
    sleep: async () => undefined,
  });
  gw.observe(w.routing.observer);
  const events: GatewayEvent[] = [];
  let error: unknown;
  try {
    for await (const e of gw.stream(
      chain ?? w.registry.route('chat.default', null, {}).chain,
      { messages: [{ role: 'user', content: 'hello' }] },
      signal,
    ))
      events.push(e);
  } catch (err) {
    error = err;
  }
  await w.routing.reader.saved();
  const text = events
    .map((e) => (e.type === 'chunk' && e.chunk.type === 'text' ? e.chunk.delta : ''))
    .join('');
  return { events, text, error, fallbacks: events.filter((e) => e.type === 'fallback') };
}

const LLAMA_OFFER = `openrouter/${LLAMA.provider_model}`;
const notFound = () =>
  new ClassifiedError('permanent', 'No endpoints found for meta-llama/llama-3.3-70b-instruct:free', {
    status: 404,
  });

describe('an offer that is gone mid-turn', () => {
  it('moves the request to the next source once, and marks the offer for the next check', async () => {
    const w = await routingWorld();
    const client = new Scripted({ [LLAMA.id]: notFound });
    const r = await run(w, client);
    // The request went on: one fallback, shown the way every fallback is, and the next model answered.
    expect(r.error).toBeUndefined();
    expect(r.fallbacks).toHaveLength(1);
    expect(r.fallbacks[0]).toMatchObject({
      type: 'fallback',
      from: LLAMA.id,
      to: QWEN.id,
      reason: 'permanent',
    });
    expect(r.text).toBe(`${QWEN.id} answered`);
    // Once: the offer was asked once and never again in this request.
    expect(client.asked).toEqual([LLAMA.id, QWEN.id]);
    // Marked: in what routing reads at once, and in what the catalogue saved.
    expect(w.routing.reader.offer(LLAMA_OFFER)?.marked).toMatchObject({ why: 'gone', until: null });
    const saved = (await w.free.store.all()).find((o) => o.id === LLAMA_OFFER);
    expect(saved?.marked?.why).toBe('gone');
    // What it says about itself is ours, never the provider's text.
    expect(saved?.marked?.detail).not.toMatch(/endpoints/i);
  });

  it('is left out of the next request, with the seam that says why', async () => {
    const w = await routingWorld();
    await run(w, new Scripted({ [LLAMA.id]: notFound }));
    const route = w.registry.route('chat.default', null, {});
    expect(route.chain.map((m) => m.id)).not.toContain(LLAMA.id);
    const seam = route.seams.find((s) => s.cause === 'free_offer');
    expect(seam?.words).toMatch(/stopped answering/i);
    // The list says it too, for the one who looks.
    const view = (await w.free.list()).offers.find((o) => o.id === LLAMA_OFFER);
    expect(view?.marked?.why).toBe('gone');
  });

  it('comes back when the provider’s own list still names it, at the next check', async () => {
    const w = await routingWorld();
    await run(w, new Scripted({ [LLAMA.id]: notFound }));
    // A mark brings the next check forward, but not within the hour.
    expect(await w.free.catalogue.checkIfDue()).toBe(false);
    w.free.clock.advance(61 * 60_000);
    expect(await w.free.catalogue.checkIfDue()).toBe(true);
    await w.fabric.refresh(true);
    expect((await w.free.store.all()).find((o) => o.id === LLAMA_OFFER)?.marked ?? null).toBeNull();
    expect(w.chain()).toContain(LLAMA.id);
  });

  it('becomes gone when the provider’s own list no longer names it', async () => {
    const w = await routingWorld();
    await run(w, new Scripted({ [LLAMA.id]: notFound }));
    const list = w.free.answers.openrouter as { data: { id: string }[] };
    w.free.answers.openrouter = { data: list.data.filter((m) => m.id !== LLAMA.provider_model) };
    w.free.clock.advance(61 * 60_000);
    expect(await w.free.catalogue.checkIfDue()).toBe(true);
    expect((await w.free.store.all()).find((o) => o.id === LLAMA_OFFER)?.status).toBe('gone');
    await w.fabric.refresh(true);
    expect(w.chain()).not.toContain(LLAMA.id);
  });
});

describe('an offer that is out of quota mid-turn', () => {
  const tired = (ms?: number) => () =>
    new ClassifiedError('transient', 'Rate limit exceeded: free-models-per-day', {
      status: 429,
      ...(ms !== undefined && { retryAfterMs: ms }),
    });

  it('is left out until the provider says it comes back', async () => {
    const w = await routingWorld();
    const r = await run(w, new Scripted({ [LLAMA.id]: tired(2 * 3_600_000) }));
    expect(r.fallbacks).toHaveLength(1);
    const m = w.routing.reader.offer(LLAMA_OFFER)?.marked;
    expect(m?.why).toBe('out_of_quota');
    expect(Date.parse(m?.until ?? '')).toBe(w.free.clock.now() + 2 * 3_600_000);
    // The next check does not clear it before its time...
    w.free.clock.advance(61 * 60_000);
    await w.free.catalogue.checkIfDue();
    await w.fabric.refresh(true);
    expect(w.chain()).not.toContain(LLAMA.id);
    // ...and does once the time has passed.
    w.free.clock.advance(2 * 3_600_000);
    await w.free.catalogue.checkIfDue();
    await w.fabric.refresh(true);
    expect(w.chain()).toContain(LLAMA.id);
  });

  it('says "quota" in the seam and when it is back', async () => {
    const w = await routingWorld();
    await run(w, new Scripted({ [LLAMA.id]: tired(2 * 3_600_000) }));
    const seam = w.registry.route('chat.default', null, {}).seams.find((s) => s.cause === 'free_offer');
    expect(seam?.words).toMatch(/quota/i);
    expect(seam?.back_at).toBe(new Date(w.free.clock.now() + 2 * 3_600_000).toISOString());
  });

  it('with no wait given, a quota answer holds it out for an hour', async () => {
    const w = await routingWorld();
    await run(w, new Scripted({ [LLAMA.id]: tired() }));
    const m = w.routing.reader.offer(LLAMA_OFFER)?.marked;
    expect(Date.parse(m?.until ?? '')).toBe(w.free.clock.now() + 3_600_000);
  });
});

describe('what is not "gone" or "out of quota"', () => {
  it('a short rate limit is not a quota: nothing is marked', async () => {
    const w = await routingWorld();
    const limited = () =>
      new ClassifiedError('transient', 'Too many requests', { status: 429, retryAfterMs: 2_000 });
    const client = new Scripted({ [LLAMA.id]: limited });
    const r = await run(w, client);
    // The gateway asked once more after the short wait, then moved on.
    expect(client.asked.filter((id) => id === LLAMA.id)).toHaveLength(2);
    expect(r.fallbacks).toHaveLength(1);
    expect(w.routing.reader.offer(LLAMA_OFFER)?.marked ?? null).toBeNull();
  });

  it('a server error is an outage, not an offer that is gone', async () => {
    const w = await routingWorld();
    const r = await run(
      w,
      new Scripted({ [LLAMA.id]: () => new ClassifiedError('transient', 'bad gateway', { status: 502 }) }),
    );
    expect(r.fallbacks).toHaveLength(1);
    expect(w.routing.reader.offer(LLAMA_OFFER)?.marked ?? null).toBeNull();
  });

  it('a stop is not the offer’s failure', async () => {
    const w = await routingWorld();
    const stop = new AbortController();
    const gate = new Scripted({
      [LLAMA.id]: () => {
        stop.abort(new Error('stopped'));
        return notFound();
      },
    });
    const r = await run(w, gate, undefined, stop.signal);
    expect(r.error).toBeDefined();
    expect(w.routing.reader.offer(LLAMA_OFFER)?.marked ?? null).toBeNull();
  });

  it('a model that is not a free offer is never marked, whatever it answers', async () => {
    const w = await routingWorld();
    const r = await run(w, new Scripted({ [SONNET.id]: notFound }), [SONNET, QWEN]);
    expect(r.fallbacks).toHaveLength(1);
    expect((await w.free.store.all()).filter((o) => o.marked)).toHaveLength(0);
  });

  it('a model on this computer is never marked', async () => {
    const w = await routingWorld();
    const ollama = w.registry.all().find((m) => m.id === 'ollama/llama3.2') as ModelConfig;
    await run(w, new Scripted({ [ollama.id]: notFound }), [ollama, QWEN]);
    expect((await w.free.store.all()).filter((o) => o.marked)).toHaveLength(0);
  });
});
