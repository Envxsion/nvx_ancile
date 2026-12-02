/**
 * ------------------------------------------------------------------
 *  Title    |  Who may reach Core, set up once at start
 *  Ref      |  DESIGN.md §4.1, §5.8 · docs/api.md (Calling the API,
 *           |  The Cockpit's address)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Everything that answers "may this request in?" is made
 *           |  here, before anything listens, so even the start-up
 *           |  screen and a restore in progress answer only the owner:
 *           |    - the install key (a script's proof),
 *           |    - the paired browsers and the desktop's pipe secret,
 *           |    - the Cockpit's own host name (a browser's address),
 *           |    - the allow-list of Host headers (DNS rebinding),
 *           |    - the origins a browser may change things from.
 *  How      |  startLocalAccess() returns what main.ts hands to every
 *           |  app it builds (createApp, stoppedApp, bootRestore), so
 *           |  none of them can be made without it.
 *  Note     |  The key is never logged. The host name is not a secret,
 *           |  so it is. Moved out of main.ts, which is over its line
 *           |  limit (packages/contracts/test/ratchets).
 * ------------------------------------------------------------------
 */

import type { Env } from '../env';
import { log } from '../obs/logger';
import { registerSecret } from '../obs/redact';
import { type CockpitHost, ensureCockpitHost } from './cockpitHost';
import { cockpitOrigins } from './guard';
import { readHostSecret } from './hostPipe';
import { HostPolicy } from './hosts';
import {
  autoPairAllowed,
  ensureLocalKey,
  FileSessionStore,
  LocalAuth,
  type LocalKey,
  pairedBrowsersPath,
} from './localAuth';

export interface LocalAccess {
  localKey: LocalKey;
  cockpit: CockpitHost;
  localAuth: LocalAuth;
  /** The host names Core answers on. */
  hosts: HostPolicy;
  /** The origins a browser may change things from: the Cockpit's own names first, then the loopback ones scripts name. */
  origins: string[];
}

/** The names a Core answers on beyond the Cockpit's own and the loopback ones (see http/hosts.ts). */
export function extraHostNames(
  env: Pick<Env, 'ANCILE_ALLOWED_HOSTS' | 'ANCILE_PUBLIC_URL' | 'ANCILE_ALLOWED_ORIGINS' | 'ANCILE_HOST'>,
): string[] {
  return [env.ANCILE_PUBLIC_URL, env.ANCILE_HOST, ...env.ANCILE_ALLOWED_ORIGINS, ...env.ANCILE_ALLOWED_HOSTS];
}

export async function startLocalAccess(env: Env, dataDir: string): Promise<LocalAccess> {
  // Who may call /api/v1 (docs/api.md): made on the first start, before anything listens. Core keeps a hash of the
  // key; the key is never logged and never put in a child process's environment.
  const localKey = await ensureLocalKey(dataDir);
  registerSecret(localKey.key);
  // The Cockpit's own host name: a browser is paired, and its session lives, there and nowhere else.
  const cockpit = await ensureCockpitHost(dataDir);
  // The paired browsers are kept beside the key (hashes of their tokens, never the tokens). Only the test profile,
  // on its own ports and in its own data folder, may pair without a confirm (autoPairAllowed).
  const localAuth = new LocalAuth({
    key: localKey.key,
    port: env.ANCILE_PORT,
    store: new FileSessionStore(pairedBrowsersPath(dataDir), (m) => log.warn({}, m)),
    autoConfirm: autoPairAllowed({
      ANCILE_PROFILE: env.ANCILE_PROFILE,
      ANCILE_PORT: env.ANCILE_PORT,
      ANCILE_DATA_DIR: dataDir,
      ANCILE_RUNTIME: env.ANCILE_RUNTIME,
    }),
  });
  // The desktop's launcher hands Core one line on standard input: the secret that pairs its own window.
  if (env.ANCILE_HOST_PIPE === '1') {
    const secret = await readHostSecret(process.stdin);
    if (secret) localAuth.setHostSecret(secret);
    else log.warn({}, 'the desktop launcher sent no secret: its window will have to be paired another way');
  }
  const hosts = new HostPolicy({ label: cockpit.label, names: extraHostNames(env) });
  const origins = cockpitOrigins(
    env.ANCILE_PUBLIC_URL,
    env.ANCILE_ALLOWED_ORIGINS,
    hosts.cockpitOrigins([env.ANCILE_PORT, env.COCKPIT_PORT]),
  );
  log.info(
    { file: localKey.path, created: localKey.created },
    localKey.created
      ? 'made the install key for the Cockpit API'
      : 'the install key for the Cockpit API is in place',
  );
  log.info(
    { host: cockpit.host, created: cockpit.created },
    cockpit.created
      ? "made the Cockpit's own host name"
      : "the Cockpit's own host name is in place (a browser opens it, not localhost)",
  );
  return { localKey, cockpit, localAuth, hosts, origins };
}
