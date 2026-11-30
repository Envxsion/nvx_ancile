/**
 * ------------------------------------------------------------------
 *  Title    |  The honest User-Agent, through a recording proxy
 *  Ref      |  WB2 §9 (the identity test) · net/proxied.ts
 *  ID       |  core tests
 * ------------------------------------------------------------------
 *  Purpose  |  Every request the layer sends (an engine, robots.txt,
 *           |  a page) goes through the person's proxy carrying
 *           |  NVXAncile's own User-Agent, never a browser's, and the
 *           |  proxy is told the checked address, never a name to look
 *           |  up again.
 *  How      |  A real HTTP proxy on 127.0.0.1 (an ephemeral port) that
 *           |  records each request and answers it from the recorded
 *           |  replies. DNS is faked to a public address; nothing
 *           |  leaves this computer.
 * ------------------------------------------------------------------
 */

import { createServer, type IncomingHttpHeaders, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { searchUserAgent } from '@nvx/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { testLayer, VERSION } from './support';

const ARTICLE =
  '<html><body><article><p>Mount Everest is the highest mountain on Earth, 8,849 metres above sea level.</p></article></body></html>';

interface Seen {
  method: string;
  target: string;
  headers: IncomingHttpHeaders;
}

let server: Server;
let port = 0;
const seen: Seen[] = [];

beforeAll(async () => {
  server = createServer((req, res) => {
    seen.push({ method: req.method ?? '', target: req.url ?? '', headers: req.headers });
    const host = req.headers.host ?? '';
    if ((req.url ?? '').endsWith('/robots.txt')) {
      res.writeHead(404).end();
      return;
    }
    if (host === 'searx.example') {
      res.writeHead(200, { 'content-type': 'application/json' }).end(
        JSON.stringify({
          results: [{ url: 'http://news.example/everest', title: 'Everest', content: 'Everest is 8,849 m.' }],
        }),
      );
      return;
    }
    res.writeHead(200, { 'content-type': 'text/html' }).end(ARTICLE);
  });
  // An https target arrives as CONNECT: recorded, then refused (no tunnel leaves this test).
  server.on('connect', (req, socket) => {
    seen.push({ method: 'CONNECT', target: req.url ?? '', headers: req.headers });
    socket.end('HTTP/1.1 403 Forbidden\r\n\r\n');
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  port = (server.address() as AddressInfo).port;
});

afterAll(async () => {
  await new Promise<void>((r) => server.close(() => r()));
});

describe('identity, through a recording proxy', () => {
  it('every request carries the honest User-Agent and names the checked address', async () => {
    const t = await testLayer({
      settings: { proxy_url: `http://127.0.0.1:${port}`, searxng_url: 'http://searx.example' },
      // No fake connect: the real proxied request. DNS answers a public address for every name.
      extra: { connect: undefined, resolve: async () => ['93.184.216.34'] },
    });
    const r = await t.layer.query({
      query: 'mount everest height',
      kind: 'general',
      engines: ['searxng'],
      read: 1,
    });
    expect(r.results.length).toBeGreaterThan(0);
    expect(r.pages[0]?.state).toBe('read');
    const plain = seen.filter((s) => s.method !== 'CONNECT');
    // The engine, then the page's robots.txt, then the page.
    expect(plain.length).toBeGreaterThanOrEqual(3);
    for (const s of plain) {
      expect(s.headers['user-agent']).toBe(searchUserAgent(VERSION));
      expect(s.headers['user-agent']).not.toMatch(/Mozilla|Chrome|Safari|curl|python/i);
      // The proxy is told the checked address, and the site's name only as the Host header.
      expect(s.target.startsWith('http://93.184.216.34:80/')).toBe(true);
    }
    expect(plain.map((s) => s.headers.host)).toContain('searx.example');
  });

  it('an https engine goes through a CONNECT to the checked address', async () => {
    seen.length = 0;
    const t = await testLayer({
      settings: { proxy_url: `http://127.0.0.1:${port}` },
      extra: { connect: undefined, resolve: async () => ['93.184.216.34'] },
    });
    const r = await t.layer.query({
      query: 'everest',
      kind: 'reference',
      engines: ['wikipedia'],
      fallback: false,
    });
    expect(r.state).toBe('none');
    expect(seen).toEqual([expect.objectContaining({ method: 'CONNECT', target: '93.184.216.34:443' })]);
  });
});
