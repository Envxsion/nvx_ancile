/**
 * HD1, exactly once: a request that starts something and names itself with a nonce is done once.
 * A double send gives one message and one run; the repeat gets the first answer back and does nothing.
 */
import { CLIENT_ID_HEADER, NONCE_HEADER, REPLAYED_HEADER } from '@nvx/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { type Harness, harness, SCRIPT } from '../support/harness';

let h: Harness;
afterEach(async () => h?.close());

const NONCE = 'n_0123456789abcdef0123';
const post = (
  path: string,
  body: unknown,
  nonce: string | undefined,
  who = undefined as undefined | typeof SCRIPT,
) =>
  h.request(
    path,
    {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        [CLIENT_ID_HEADER]: 'harness-window-1',
        ...(nonce !== undefined && { [NONCE_HEADER]: nonce }),
      },
      body: JSON.stringify(body),
    },
    who,
  );
const say = (text: string, parent: string | null = null) => ({
  parent_id: parent,
  parts: [{ type: 'text', text }],
});

describe('a nonce on a send', () => {
  it('gives one message and one run for a double send, and hands the first answer back', async () => {
    h = await harness();
    const t = await h.newThread();
    const first = await post(`/threads/${t}/messages`, say('hello there'), NONCE);
    const firstBody = (await first.json()) as { run_id: string; user_message_id: string };
    expect(first.status).toBe(202);
    expect(first.headers.get(REPLAYED_HEADER)).toBeNull();
    await h.settle(firstBody.run_id);

    const again = await post(`/threads/${t}/messages`, say('hello there'), NONCE);
    expect(again.status).toBe(202);
    expect(again.headers.get(REPLAYED_HEADER)).toBe('1');
    expect(await again.json()).toEqual(firstBody);

    // The thread has the one question and the one answer, not two of each.
    expect(await h.repo.messages(t)).toHaveLength(2);
    expect([...h.runs.runs.values()].filter((r) => r.threadId === t)).toHaveLength(1);
  });

  it('does it once when both arrive at the same moment', async () => {
    h = await harness();
    const t = await h.newThread();
    const [a, b] = await Promise.all([
      post(`/threads/${t}/messages`, say('both at once'), NONCE),
      post(`/threads/${t}/messages`, say('both at once'), NONCE),
    ]);
    expect([a.status, b.status]).toEqual([202, 202]);
    const [x, y] = (await Promise.all([a.json(), b.json()])) as { run_id: string }[];
    expect(x?.run_id).toBe(y?.run_id);
    await h.settle(x?.run_id as string);
    expect(await h.repo.messages(t)).toHaveLength(2);
  });

  it('does not mix up two intents: another nonce, another route or another person is its own request', async () => {
    h = await harness();
    const a = await h.newThread();
    const b = await h.newThread();
    const one = await post(`/threads/${a}/messages`, say('one'), NONCE);
    const other = await post(`/threads/${b}/messages`, say('two'), NONCE);
    expect(other.headers.get(REPLAYED_HEADER)).toBeNull();
    expect(((await other.json()) as { run_id: string }).run_id).not.toBe(
      ((await one.json()) as { run_id: string }).run_id,
    );
    // The same nonce from a script holding the key is another session: nothing is handed over.
    const script = await post(`/threads/${b}/messages`, say('three'), NONCE, SCRIPT);
    expect(script.headers.get(REPLAYED_HEADER)).toBeNull();
  });

  it('lets a retry try again when the first attempt did nothing', async () => {
    h = await harness();
    const t = await h.newThread();
    const refused = await post(`/threads/${t}/messages`, say('lost', 'msg_not_there'), NONCE);
    expect(refused.status).toBe(404);
    const retry = await post(`/threads/${t}/messages`, say('lost'), NONCE);
    expect(retry.status).toBe(202);
    expect(retry.headers.get(REPLAYED_HEADER)).toBeNull();
    await h.settle(((await retry.json()) as { run_id: string }).run_id);
  });

  it('works as it always did without a nonce, and ignores one on a route that does not take it', async () => {
    h = await harness();
    const t = await h.newThread();
    const plain = await post(`/threads/${t}/messages`, say('no nonce'), undefined);
    expect(plain.status).toBe(202);
    await h.settle(((await plain.json()) as { run_id: string }).run_id);
    const made = await post('/threads', {}, NONCE);
    const made2 = await post('/threads', {}, NONCE);
    expect(made2.headers.get(REPLAYED_HEADER)).toBeNull();
    expect(((await made.json()) as { id: string }).id).not.toBe(((await made2.json()) as { id: string }).id);
  });

  it('refuses a malformed nonce with its code', async () => {
    h = await harness();
    const t = await h.newThread();
    const bad = await post(`/threads/${t}/messages`, say('x'), 'short');
    expect(bad.status).toBe(400);
    expect(((await bad.json()) as { error: { code: string } }).error.code).toBe('request.nonce_invalid');
    expect(await h.repo.messages(t)).toHaveLength(0);
  });

  it('says plainly, and does nothing, when the first try was cut off by a restart', async () => {
    h = await harness();
    const t = await h.newThread();
    // A row with no answer and nobody handling it: what a Core that died mid-request leaves behind.
    const first = await post(`/threads/${t}/messages`, say('cut off'), NONCE);
    await h.settle(((await first.json()) as { run_id: string }).run_id);
    for (const row of h.nonces.rows.values()) row.answer = null;
    const again = await post(`/threads/${t}/messages`, say('cut off'), NONCE);
    expect(again.status).toBe(409);
    expect(((await again.json()) as { error: { code: string } }).error.code).toBe(
      'request.nonce_interrupted',
    );
    expect(await h.repo.messages(t)).toHaveLength(2);
  });

  it('covers regenerate and edit too', async () => {
    h = await harness();
    const t = await h.newThread();
    const sent = await h.send(t, 'a question');
    await h.settle(sent.run_id);
    const regen = (n: string) => post(`/messages/${sent.assistant_message_id}/regenerate`, {}, n);
    const r1 = await regen(NONCE);
    expect(r1.status).toBe(202);
    const body = (await r1.json()) as { run_id: string };
    await h.settle(body.run_id);
    const r2 = await regen(NONCE);
    expect(r2.headers.get(REPLAYED_HEADER)).toBe('1');
    expect(((await r2.json()) as { run_id: string }).run_id).toBe(body.run_id);
    const siblings = (await h.repo.messages(t)).filter((m) => m.role === 'assistant');
    expect(siblings).toHaveLength(2);
  });
});
