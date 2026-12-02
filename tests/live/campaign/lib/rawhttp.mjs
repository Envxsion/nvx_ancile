/**
 * ------------------------------------------------------------------
 *  Title    |  One HTTP request with headers a script may not set
 *  Ref      |  live campaign · IK1 (Host names) · services/core/src/http/hosts.ts
 *  ID       |  tests
 * ------------------------------------------------------------------
 *  Purpose  |  `fetch` will not let a script choose its own `Host`,
 *           |  `Sec-Fetch-*` or `Accept` as a browser would. The pairing
 *           |  checks need exactly that: an unknown Host, a browser page
 *           |  load on `localhost`, a browser API call with no key.
 *  How      |  `rawGet(url, headers)` uses node:http, follows nothing,
 *           |  and answers `{ status, headers, body, setCookie }`.
 *           |  `cookieParts` reads one Set-Cookie into its attributes.
 *  Note     |  Sends nothing but what it is given. Never prints a key.
 * ------------------------------------------------------------------
 */

import { request } from 'node:http';

export function rawGet(url, headers = {}, { method = 'GET', timeoutMs = 8000 } = {}) {
  const u = new URL(url);
  return new Promise((resolve, reject) => {
    const req = request(
      {
        hostname: u.hostname,
        port: u.port,
        path: `${u.pathname}${u.search}`,
        method,
        headers,
        timeout: timeoutMs,
      },
      (res) => {
        let body = '';
        res.on('data', (c) => {
          body += c;
        });
        res.on('end', () =>
          resolve({
            status: res.statusCode,
            headers: res.headers,
            body,
            setCookie: res.headers['set-cookie'] ?? [],
          }),
        );
      },
    );
    req.on('timeout', () => req.destroy(new Error(`no answer in ${timeoutMs} ms`)));
    req.on('error', reject);
    req.end();
  });
}

/** `name=value; Max-Age=1; Path=/; HttpOnly; SameSite=Strict` as { name, value, attrs: { path, httponly, samesite, ... } }. */
export function cookieParts(line) {
  const [pair = '', ...rest] = String(line).split(';');
  const eq = pair.indexOf('=');
  const attrs = {};
  for (const a of rest) {
    const [k = '', ...v] = a.trim().split('=');
    attrs[k.toLowerCase()] = v.length ? v.join('=') : true;
  }
  return { name: pair.slice(0, eq).trim(), value: pair.slice(eq + 1).trim(), attrs };
}

/** Is a Set-Cookie line a safe session cookie for the Cockpit's own name, over http or https? */
export function cookieProblems(line, { secure = false } = {}) {
  const c = cookieParts(line);
  const bad = [];
  if (c.attrs.httponly !== true) bad.push('not HttpOnly');
  if (String(c.attrs.samesite ?? '').toLowerCase() !== 'strict') bad.push('not SameSite=Strict');
  if (c.attrs.path !== '/') bad.push('Path is not /');
  if ('domain' in c.attrs) bad.push('has a Domain, so it would be sent to other hosts');
  if (secure && c.attrs.secure !== true) bad.push('not Secure over https');
  if (secure && !c.name.startsWith('__Host-')) bad.push('no __Host- prefix over https');
  if (!secure && c.name.startsWith('__Host-'))
    bad.push('a __Host- prefix over http (a browser would drop it)');
  return bad;
}
