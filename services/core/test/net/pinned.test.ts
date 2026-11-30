/**
 * ------------------------------------------------------------------
 *  Title    |  Pinned fetches: connect to the address that was checked
 *  Ref      |  net/pinned.ts · images/remote.ts · SC6 (DNS rebinding)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  A name that answers with a public address for the check
 *           |  and a private one a moment later must not reach inside:
 *           |  the request goes to the checked address, and every
 *           |  redirect is checked again. Fake DNS and a fake request
 *           |  function; no socket is opened.
 * ------------------------------------------------------------------
 */

import { EventEmitter } from 'node:events';
import type { request as httpRequest } from 'node:http';
import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { fetchRemoteImage } from '../../src/images/remote';
import { pinnedRequest, publicAddress } from '../../src/net/pinned';

const png = () => Buffer.from('89504e470d0a1a0a0000000d4948445200000001000000010806000000', 'hex');

/** A resolver that answers public first and this computer afterwards (the rebinding attack). */
function rebinding() {
  let calls = 0;
  const resolve = async (_host: string) => {
    calls++;
    return calls === 1 ? ['93.184.216.34'] : ['127.0.0.1'];
  };
  return { resolve, calls: () => calls };
}

const code = async (p: Promise<unknown>) => {
  try {
    await p;
    return null;
  } catch (e) {
    return (e as { code?: string }).code ?? String(e);
  }
};

describe('publicAddress', () => {
  it('refuses when any answer is inside, in any spelling', async () => {
    await expect(publicAddress('x.test', async () => ['93.184.216.34', '10.0.0.1'])).rejects.toMatchObject({
      why: 'inside',
    });
    await expect(publicAddress('2852039166', async () => [])).rejects.toMatchObject({ why: 'inside' });
    await expect(publicAddress('[::ffff:7f00:1]', async () => [])).rejects.toMatchObject({ why: 'inside' });
    await expect(publicAddress('nowhere.test', async () => [])).rejects.toMatchObject({ why: 'not_found' });
    expect(await publicAddress('example.org', async () => ['93.184.216.34'])).toEqual({
      address: '93.184.216.34',
      family: 4,
    });
  });
});

describe('remote images connect to the checked address', () => {
  it('a name that changes its answer after the check still reaches only the checked address', async () => {
    const dns = rebinding();
    const seen: string[] = [];
    const got = await fetchRemoteImage('https://img.attacker.example/a.png', {
      resolve: dns.resolve,
      connect: async (_url, _init, pinned) => {
        seen.push(pinned.address);
        return new Response(png());
      },
    });
    expect(got.mime).toBe('image/png');
    expect(seen).toEqual(['93.184.216.34']);
    expect(dns.calls()).toBe(1);
  });

  it('every redirect is checked again: to a name now pointing inside, or a metadata address in any spelling', async () => {
    const dns = rebinding();
    const hop = (location: string) => async (url: string) =>
      url.includes('img.attacker.example')
        ? new Response(null, { status: 302, headers: { location } })
        : new Response(png());
    // The second lookup (the redirect's) answers 127.0.0.1: refused.
    expect(
      await code(
        fetchRemoteImage('https://img.attacker.example/a.png', {
          resolve: dns.resolve,
          connect: hop('https://other.attacker.example/b.png'),
        }),
      ),
    ).toBe('image.remote_blocked');
    for (const location of [
      'http://2852039166/latest/',
      'http://[::ffff:a9fe:a9fe]/',
      'http://0xa9.0xfe.0xa9.0xfe/',
    ])
      expect(
        await code(
          fetchRemoteImage('https://img.attacker.example/a.png', {
            resolve: async () => ['93.184.216.34'],
            connect: hop(location),
          }),
        ),
        location,
      ).toBe('image.remote_blocked');
  });
});

describe('a site that drops the connection mid-reply', () => {
  // 25 Nov: a redirect's body was skipped with no error listener, so Node's "aborted" (ECONNRESET) on it was an
  // uncaught exception and Core exited, twice, in a run fetching stock pages.
  const seen: Readable[] = [];
  const dropping = (status: number) =>
    ((_url: URL, _opts: object, onRes: (r: unknown) => void) => {
      const req = new EventEmitter() as EventEmitter & { end: () => void };
      req.end = () => {
        const res = Object.assign(new Readable({ read() {} }), {
          statusCode: status,
          headers: status === 302 ? { location: 'https://example.com/b' } : { 'content-type': 'text/html' },
        });
        seen.push(res);
        onRes(res);
        // Node emits "aborted" on a response with no error listener as an uncaught exception.
        if (res.listenerCount('error') === 0) return;
        res.push(Buffer.from('<html>'));
        res.destroy(Object.assign(new Error('aborted'), { code: 'ECONNRESET' }));
      };
      return req;
    }) as unknown as typeof httpRequest;

  it('a redirect is listened to for errors, so its dropped connection cannot stop Core', async () => {
    const res = await pinnedRequest(
      'https://stooq.com/q',
      {},
      { address: '93.184.216.34', family: 4 },
      dropping(302),
    );
    expect(res.status).toBe(302);
    expect(seen.at(-1)?.listenerCount('error')).toBeGreaterThan(0);
  });

  it('a body whose connection drops fails its reader, not Core', async () => {
    const res = await pinnedRequest(
      'https://stooq.com/q',
      {},
      { address: '93.184.216.34', family: 4 },
      dropping(200),
    );
    await expect(res.text()).rejects.toThrow();
  });
});

describe('pinnedRequest', () => {
  it('answers every lookup with the pinned address, whatever the host', async () => {
    const answers: unknown[] = [];
    const send = ((
      _url: URL,
      opts: { lookup: (h: string, o: object, cb: (...a: unknown[]) => void) => void },
      onRes: (r: unknown) => void,
    ) => {
      opts.lookup('img.attacker.example', {}, (...a: unknown[]) => answers.push(a));
      opts.lookup('img.attacker.example', { all: true }, (...a: unknown[]) => answers.push(a));
      const req = new EventEmitter() as EventEmitter & { end: () => void };
      req.end = () => {
        const res = Object.assign(Readable.from([png()]), {
          statusCode: 200,
          headers: { 'content-type': 'image/png' },
        });
        onRes(res);
      };
      return req;
    }) as unknown as typeof httpRequest;
    const res = await pinnedRequest(
      'https://img.attacker.example/a.png',
      { headers: { accept: 'image/png' } },
      { address: '93.184.216.34', family: 4 },
      send,
    );
    expect(res.status).toBe(200);
    expect(Buffer.from(await res.arrayBuffer()).equals(png())).toBe(true);
    expect(answers).toEqual([
      [null, '93.184.216.34', 4],
      [null, [{ address: '93.184.216.34', family: 4 }]],
    ]);
  });
});
