/**
 * Title    |  The sweep's set-up
 * Ref      |  DC1 (every control does something)
 * ID       |  tests/sweep/global-setup.ts
 * Purpose  |  Connect the sweep's browser to a throwaway stack the way `pnpm pair` does, and finish onboarding.
 * How      |  Needs SWEEP_BASE_URL (the Cockpit) and SWEEP_KEY_FILE (that Core's install key file). Refuses the
 *          |  everyday stack (7700, 7701) and any Core that has Claude Code on: the sweep presses everything, so it
 *          |  must never reach a real model, a real account or your workspace.
 * Note     |  The key is sent as a Bearer token and never printed.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  COCKPIT_HOST_FILE,
  cockpitHostName,
  parseCockpitLabel,
} from '../../packages/contracts/src/cockpit-host';

export const SWEEP_AUTH_STATE = fileURLToPath(new URL('./.auth/state.json', import.meta.url));
const EVERYDAY = new Set(['7700', '7701', '7911']);

export default async function globalSetup() {
  const base = process.env.SWEEP_BASE_URL;
  const keyFile = process.env.SWEEP_KEY_FILE;
  if (!base || !keyFile)
    throw new Error(
      'Set SWEEP_BASE_URL (the throwaway Cockpit, such as http://localhost:7801) and SWEEP_KEY_FILE (its Core install key file, such as data/e2e/local-api.key). The sweep presses every control, so it runs only against a throwaway stack: pnpm start:e2e.',
    );
  const url = new URL(base);
  if (EVERYDAY.has(url.port))
    throw new Error(`${base} is the everyday stack. The sweep never runs there: use pnpm start:e2e.`);
  const key = readFileSync(keyFile, 'utf8').trim();
  const auth = { authorization: `Bearer ${key}` };
  const get = async <T>(path: string): Promise<T> => {
    const r = await fetch(`${base}/api/v1${path}`, { headers: auth });
    if (!r.ok)
      throw new Error(
        `GET ${path} on ${base} answered ${r.status}. Is this a throwaway stack with its key in ${keyFile}?`,
      );
    return (await r.json()) as T;
  };
  const cc = await get<{ installed: boolean; off_reason?: string | null }>('/claude-code/status');
  if (!cc.off_reason || cc.installed)
    throw new Error(
      `Core behind ${base} has Claude Code on. The sweep would press real sessions. Start the test profile (ANCILE_PROFILE=e2e).`,
    );
  const minted = await fetch(`${base}/api/v1/session/pair-codes`, { method: 'POST', headers: auth });
  if (!minted.ok) throw new Error(`Core did not give a pairing code: ${minted.status}`);
  const { code } = (await minted.json()) as { code: string };
  const paired = await fetch(`${base}/api/v1/session/pair?code=${encodeURIComponent(code)}`, {
    redirect: 'manual',
  });
  const setCookie = paired.headers.getSetCookie().find((c) => c.startsWith('ancile_session_'));
  if (paired.status !== 303 || !setCookie)
    throw new Error(`Core did not pair the browser (answered ${paired.status}).`);
  const [pair = ''] = setCookie.split(';');
  const eq = pair.indexOf('=');
  const origin = url.origin;
  // A browser is paired on the Cockpit's own host name (cockpit-host beside the key), where the dev server sends a page
  // opened on localhost; the specs' own API calls stay on the base address. The session is given to both.
  let cockpit: string | null = null;
  try {
    const label = parseCockpitLabel(readFileSync(join(dirname(keyFile), COCKPIT_HOST_FILE), 'utf8'));
    cockpit = label ? cockpitHostName(label) : null;
  } catch {
    /* Core has not made it: the base address is all there is */
  }
  const ui = [
    {
      name: 'nvx.ancile.ui',
      value: JSON.stringify({ state: { live: { modelId: 'offline/test' } }, version: 0 }),
    },
  ];
  const state = {
    cookies: [url.hostname, ...(cockpit ? [cockpit] : [])].map((domain) => ({
      name: pair.slice(0, eq),
      value: pair.slice(eq + 1),
      domain,
      path: '/',
      expires: Math.floor(Date.now() / 1000) + 24 * 60 * 60,
      httpOnly: true,
      secure: false,
      sameSite: 'Strict' as const,
    })),
    origins: [origin, ...(cockpit ? [`http://${cockpit}:${url.port}`] : [])].map((o) => ({
      origin: o,
      localStorage: ui,
    })),
  };
  mkdirSync(dirname(SWEEP_AUTH_STATE), { recursive: true });
  writeFileSync(SWEEP_AUTH_STATE, JSON.stringify(state), { mode: 0o600 });
  const res = await fetch(`${base}/api/v1/setup/complete`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie: pair, origin },
    body: JSON.stringify({ preset: 'balanced' }),
  });
  if (!res.ok && res.status !== 409)
    throw new Error(`Could not finish setup: ${res.status} ${await res.text()}`);
  // The throwaway stack keeps what an earlier sweep left (panes floated, a second thread, tours done): every run starts
  // from the layout and the help progress a new install has, so a run answers for the product, not for the last run.
  for (const key of ['workspace', 'help']) {
    await fetch(`${base}/api/v1/ui-state/${key}`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json', cookie: pair, origin },
      body: JSON.stringify({ value: null }),
    }).catch(() => undefined);
  }
}
