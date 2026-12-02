/**
 * ------------------------------------------------------------------
 *  Title    |  Tests: the dev server and the Cockpit's own host name
 *  Ref      |  IK1 · vite.cockpit-host.ts · docs/api.md (The Cockpit's address)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  A page opened on localhost or 127.0.0.1 goes on to the
 *           |  Cockpit's own host name (where the session cookie
 *           |  lives) and nothing else is touched: not a script, not a
 *           |  browser's own fetch, not another address, and not a dev
 *           |  server with no Core behind it.
 * ------------------------------------------------------------------
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { cockpitAddressFor, readLabel } from '../vite.cockpit-host';

const LABEL = 'abcdefghij234567';
const OWN = `${LABEL}.ancile.localhost`;
const NAVIGATE = { 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document', 'sec-fetch-site': 'none' };
const ask = (
  host: string | undefined,
  url: string,
  headers: Record<string, string> = {},
  method = 'GET',
) => ({
  method,
  url,
  headers: { ...(host !== undefined && { host }), ...headers },
});

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe('a page opened on a shared name', () => {
  it('goes to the same path, query and port on the Cockpit’s own name', () => {
    expect(cockpitAddressFor(ask('localhost:7701', '/', NAVIGATE), LABEL)).toBe(`http://${OWN}:7701/`);
    expect(cockpitAddressFor(ask('127.0.0.1:7801', '/t/thr_1?panel=sources', NAVIGATE), LABEL)).toBe(
      `http://${OWN}:7801/t/thr_1?panel=sources`,
    );
    expect(cockpitAddressFor(ask('[::1]:7701', '/settings', NAVIGATE), LABEL)).toBe(
      `http://${OWN}:7701/settings`,
    );
    expect(cockpitAddressFor(ask('LOCALHOST:7701', '/', NAVIGATE), LABEL)).toBe(`http://${OWN}:7701/`);
  });

  it('includes the pairing address an old `pnpm pair` or a script opened in a browser', () => {
    const path = '/api/v1/session/pair?code=abc&next=%2Fsettings';
    expect(cockpitAddressFor(ask('localhost:7701', path, NAVIGATE), LABEL)).toBe(`http://${OWN}:7701${path}`);
  });

  it('a browser too old to send Sec-Fetch headers is told by asking for a page', () => {
    expect(cockpitAddressFor(ask('localhost:7701', '/', { accept: 'text/html,*/*;q=0.8' }), LABEL)).toBe(
      `http://${OWN}:7701/`,
    );
  });
});

describe('everything else is left alone', () => {
  it('the Cockpit’s own name, another name and a name that merely starts like a shared one', () => {
    expect(cockpitAddressFor(ask(`${OWN}:7701`, '/', NAVIGATE), LABEL)).toBeNull();
    expect(cockpitAddressFor(ask('ancile.example.com', '/', NAVIGATE), LABEL)).toBeNull();
    expect(cockpitAddressFor(ask('localhost.evil.example:7701', '/', NAVIGATE), LABEL)).toBeNull();
    expect(cockpitAddressFor(ask(undefined, '/', NAVIGATE), LABEL)).toBeNull();
  });

  it('a script, a browser’s own fetch, a module request and a change are not page loads', () => {
    expect(cockpitAddressFor(ask('localhost:7701', '/', { accept: '*/*' }), LABEL)).toBeNull();
    expect(
      cockpitAddressFor(
        ask('localhost:7701', '/api/v1/threads', {
          'sec-fetch-mode': 'cors',
          'sec-fetch-site': 'same-origin',
          accept: 'text/html',
        }),
        LABEL,
      ),
    ).toBeNull();
    expect(
      cockpitAddressFor(
        ask('localhost:7701', '/src/main.tsx', {
          'sec-fetch-dest': 'script',
          'sec-fetch-site': 'same-origin',
        }),
        LABEL,
      ),
    ).toBeNull();
    expect(cockpitAddressFor(ask('localhost:7701', '/api/v1/threads', NAVIGATE, 'POST'), LABEL)).toBeNull();
  });

  it('a dev server with no label (no Core behind it) does not move', () => {
    expect(cockpitAddressFor(ask('localhost:7901', '/', NAVIGATE), null)).toBeNull();
  });
});

describe('the label is read from the data folder named for the dev server', () => {
  const folder = () => {
    const d = mkdtempSync(join(tmpdir(), 'ancile-vite-'));
    dirs.push(d);
    return d;
  };

  it('a label, and nothing when there is no folder named, no file, or no label in it', () => {
    const d = folder();
    expect(readLabel(d)).toBeNull();
    writeFileSync(join(d, 'cockpit-host'), `${LABEL}\n`);
    expect(readLabel(d)).toBe(LABEL);
    writeFileSync(join(d, 'cockpit-host'), 'localhost');
    expect(readLabel(d)).toBeNull();
    expect(readLabel(undefined)).toBeNull();
  });
});
