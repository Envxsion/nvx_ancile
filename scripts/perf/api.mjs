/**
 * ------------------------------------------------------------------
 *  Title    |  Core's API, as the paired browser
 *  Ref      |  EF1 §2 · docs/api.md (Calling the API)
 *  ID       |  scripts/perf
 * ------------------------------------------------------------------
 *  Purpose  |  Call Core the way the Cockpit does, so the fixture can
 *           |  be made and the routes measured with the same requests
 *           |  a person's browser makes.
 *  How      |  pair() spends a one-time code (scripts/local-api.mjs
 *           |  sessionHeaders) and keeps the session cookie; every call
 *           |  after it carries the cookie and an Origin the Cockpit
 *           |  would send. Nothing here prints the key or the cookie.
 * ------------------------------------------------------------------
 */

import { sessionHeaders } from '../local-api.mjs';

export class PerfApi {
  /** @param {{ coreUrl: string, origin: string, session: { cookie: string, origin: string } }} o */
  constructor({ coreUrl, session }) {
    this.coreUrl = coreUrl;
    this.session = session;
  }

  /** A session for this Core. `origin` is one Core allows (the dev Cockpit's). */
  static async pair({ coreUrl, key, origin }) {
    const session = await sessionHeaders({ coreUrl, key, origin });
    return new PerfApi({ coreUrl, session });
  }

  /** The session cookie as a name and value, for a browser context. */
  cookie() {
    const eq = this.session.cookie.indexOf('=');
    return { name: this.session.cookie.slice(0, eq), value: this.session.cookie.slice(eq + 1) };
  }

  /** One request. Never throws on a status: the caller decides what a 404 means. */
  async call(method, path, body, { timeoutMs = 60_000 } = {}) {
    const started = performance.now();
    const res = await fetch(`${this.coreUrl}/api/v1${path}`, {
      method,
      headers: {
        cookie: this.session.cookie,
        origin: this.session.origin,
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
    const text = await res.text();
    const ms = Math.round((performance.now() - started) * 10) / 10;
    let json = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      /* not JSON (an export, a stream) */
    }
    return { status: res.status, ok: res.ok, json, text, ms, bytes: Buffer.byteLength(text) };
  }

  get = (path) => this.call('GET', path);
  post = (path, body = {}) => this.call('POST', path, body);

  /** The body of a call that must have worked. */
  async need(method, path, body) {
    const r = await this.call(method, path, body);
    if (!r.ok) throw new Error(`${method} ${path} answered ${r.status}: ${r.text.slice(0, 300)}`);
    return r.json;
  }
}
