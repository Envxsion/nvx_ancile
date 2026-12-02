/**
 * ------------------------------------------------------------------
 *  Title    |  Pairing a browser with this install
 *  Ref      |  DESIGN.md §4.1 · docs/api.md (Calling the API) ·
 *           |  docs/permissions.md (Owner actions)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  A browser has no way to read the install key (and must
 *           |  not be given it), and a program that holds the key must
 *           |  not become "the owner" by asking. Pairing turns a proof
 *           |  of the key into a PENDING request, and a person's
 *           |  confirm, in a browser that is already theirs, into a
 *           |  session. The key never appears in an address, a history
 *           |  or a log, and no session is made from it.
 *  How      |  POST /session/pair-codes (install key only) returns a
 *           |  one-time code, good for 60 seconds. `pnpm pair` opens
 *           |  GET /session/pair?code=… in the browser; Core spends the
 *           |  code and makes a pending pairing: a four-digit match
 *           |  code, the browser's name and what asked for the code.
 *           |  The browser holds a pending cookie (no session) and
 *           |  answers 303 to `/?pairing=waiting`, where the Cockpit
 *           |  asks GET /session/pair/status until someone answers.
 *           |  A paired browser lists the waiting requests (GET
 *           |  /session/pairings) and confirms or declines one; the
 *           |  waiting browser's next status answer sets its session
 *           |  cookie (HttpOnly, SameSite=Strict, 400 days; a random
 *           |  token whose hash Core keeps). While nothing is paired,
 *           |  the terminal that started NVX Ancile confirms with the
 *           |  key (/session/terminal-pairings), and only then.
 *           |  The desktop asks for its own window's code with the
 *           |  secret its launcher handed Core over a pipe
 *           |  (/session/host-pair-codes); that code makes a session at
 *           |  once. In the test profile alone, a code makes a session
 *           |  at once (autoPairAllowed in localAuth.ts).
 *           |  GET /session/paired lists the paired browsers and DELETE
 *           |  /session/paired/:id takes one off (the current one is
 *           |  signed out).
 *  Note     |  Mounted in the running app and in the start-up app, so a
 *           |  browser can be paired when Core has stopped on a
 *           |  database problem too. The responses are never cached
 *           |  and send no Referer on, whatever they redirect to.
 * ------------------------------------------------------------------
 */

import { AncileError, PAIRING_IN_BROWSER } from '@nvx/contracts';
import { Hono } from 'hono';
import type { AppEnv } from '../app';
import { type LocalAuth, type PairingView, safeNext } from './localAuth';

const notFound = () =>
  new AncileError({
    code: 'pairing.not_found',
    title: 'That request is gone',
    hint: 'It was answered, or it waited too long. Ask again from the browser you want to connect.',
    status: 404,
    errorClass: 'permanent',
  });

const inBrowser = () =>
  new AncileError({
    code: PAIRING_IN_BROWSER,
    title: 'A browser is already paired',
    hint: 'Confirm the request in NVX Ancile, in the browser or the desktop window that is already connected.',
    status: 403,
    errorClass: 'permanent',
  });

const wire = (p: PairingView) => ({
  id: p.id,
  match_code: p.matchCode,
  browser: p.browser,
  asked_by: p.askedBy,
  address: p.address,
  asked_at: new Date(p.askedAt).toISOString(),
  expires_in_s: p.expiresInS,
});

export function pairingRoutes(auth: LocalAuth, opts: { secure?: boolean } = {}) {
  const r = new Hono<AppEnv>();

  // Behind a TLS-terminating proxy the request itself says http; the public URL or the forwarded scheme says https.
  const isHttps = (c: { req: { url: string; header: (n: string) => string | undefined } }) =>
    opts.secure === true ||
    new URL(c.req.url).protocol === 'https:' ||
    c.req.header('x-forwarded-proto')?.split(',')[0]?.trim() === 'https';

  /* ---- the code ------------------------------------------------------------------------ */

  r.post('/session/pair-codes', (c) => {
    c.header('cache-control', 'no-store');
    return c.json(auth.mintPairCode({ userAgent: c.req.header('user-agent') }), 201);
  });

  r.post('/session/host-pair-codes', (c) => {
    c.header('cache-control', 'no-store');
    const bearer = /^Bearer\s+(\S+)\s*$/i.exec(c.req.header('authorization') ?? '')?.[1];
    if (!auth.isHostSecret(bearer))
      throw new AncileError({
        code: 'auth.local_key_required',
        title: 'This is for the desktop app only',
        hint: 'The desktop app connects its own window. To connect a browser, run `pnpm pair`.',
        status: 401,
        errorClass: 'permanent',
      });
    return c.json(auth.mintPairCode({ host: true }), 201);
  });

  /* ---- the new browser ------------------------------------------------------------------- */

  r.get('/session/pair', (c) => {
    c.header('cache-control', 'no-store');
    c.header('referrer-policy', 'no-referrer');
    const code = c.req.query('code');
    const redeemed = code
      ? auth.redeemPairCode(code, {
          userAgent: c.req.header('user-agent'),
          address: c.req.header('host'),
          next: safeNext(c.req.query('next')),
        })
      : null;
    if (!redeemed) return c.redirect('/?pair=failed', 303);
    if (redeemed.kind === 'busy') return c.redirect('/?pair=busy', 303);
    if (redeemed.kind === 'session') {
      c.header('set-cookie', auth.setCookie(redeemed.token, isHttps(c)));
      return c.redirect(redeemed.next, 303);
    }
    c.header('set-cookie', auth.setPendingCookie(redeemed.pendingToken, isHttps(c)));
    return c.redirect('/?pairing=waiting', 303);
  });

  r.get('/session/pair/status', (c) => {
    c.header('cache-control', 'no-store');
    const claim = auth.claim(auth.pendingTokenIn(c.req.header('cookie')));
    const secure = isHttps(c);
    if (claim.token) {
      c.header('set-cookie', auth.setCookie(claim.token, secure));
      c.header('set-cookie', auth.clearPendingCookie(secure), { append: true });
    } else if (claim.status !== 'waiting') {
      c.header('set-cookie', auth.clearPendingCookie(secure));
    }
    return c.json({
      status: claim.status,
      match_code: claim.matchCode,
      expires_in_s: claim.expiresInS,
      next: claim.next,
    });
  });

  /* ---- a paired browser answers ---------------------------------------------------------- */

  r.get('/session/pairings', (c) => {
    c.header('cache-control', 'no-store');
    return c.json({ items: auth.pendingList().map(wire) });
  });

  r.post('/session/pairings/:id/confirm', (c) => {
    if (!auth.confirm(c.req.param('id'), 'confirmed')) throw notFound();
    return c.json({ ok: true });
  });

  r.post('/session/pairings/:id/decline', (c) => {
    if (!auth.decline(c.req.param('id'))) throw notFound();
    return c.json({ ok: true });
  });

  /* ---- the terminal, while nothing is paired --------------------------------------------- */

  r.get('/session/terminal-pairings', (c) => {
    c.header('cache-control', 'no-store');
    if (auth.anyPaired()) throw inBrowser();
    return c.json({ items: auth.pendingList().map(wire) });
  });

  r.post('/session/terminal-pairings/:id/confirm', (c) => {
    if (auth.anyPaired()) throw inBrowser();
    if (!auth.confirm(c.req.param('id'), 'terminal')) throw notFound();
    return c.json({ ok: true });
  });

  r.post('/session/terminal-pairings/:id/decline', (c) => {
    if (auth.anyPaired()) throw inBrowser();
    if (!auth.decline(c.req.param('id'))) throw notFound();
    return c.json({ ok: true });
  });

  /* ---- who is paired --------------------------------------------------------------------- */

  r.get('/session/paired', (c) => {
    c.header('cache-control', 'no-store');
    const current = c.get('presented')?.sessionId ?? null;
    return c.json({
      items: auth.sessionList(current).map((s) => ({
        id: s.id,
        name: s.name,
        how: s.how,
        paired_at: new Date(s.pairedAt).toISOString(),
        last_seen_at: new Date(s.lastSeenAt).toISOString(),
        current: s.current,
      })),
    });
  });

  r.delete('/session/paired/:id', (c) => {
    const current = c.get('presented')?.sessionId ?? null;
    const gone = auth.remove(c.req.param('id'));
    if (!gone) throw notFound();
    const signedOut = gone.id === current;
    if (signedOut) c.header('set-cookie', auth.clearCookie(isHttps(c)));
    return c.json({ removed: true, signed_out: signedOut });
  });

  return r;
}
