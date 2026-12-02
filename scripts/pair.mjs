#!/usr/bin/env node
/**
 * ------------------------------------------------------------------
 *  Title    |  pnpm pair
 *  Ref      |  docs/api.md (Calling the API) · docs/getting-started.md
 *  ID       |  scripts
 * ------------------------------------------------------------------
 *  Purpose  |  Connect your browser to the NVX Ancile that `pnpm start`
 *           |  is running. Core answers only its owner, and a browser
 *           |  proves it is yours once, with a session it keeps for
 *           |  400 days. Until then the Cockpit says "Connect this
 *           |  browser".
 *  How      |  Reads the install key (data/local-api.key; the test
 *           |  profile's is in data/e2e), asks Core for a one-time code
 *           |  and opens the default browser at the address that spends
 *           |  it. That makes a request, not a session: the browser
 *           |  waits, showing a code, until you confirm it. If a window
 *           |  is already connected, it asks there ("Pair this
 *           |  browser?"). If none is (a fresh install), this terminal
 *           |  asks you, and shows who is asking. The key never goes
 *           |  into an address, and nothing printed here is the key.
 *           |  The browser is opened on the Cockpit's own host name,
 *           |  <label>.ancile.localhost, never on localhost (a session
 *           |  cookie belongs to a name, and other apps share localhost).
 *  Note     |  Flags: --e2e (the test profile, where a code is a
 *           |  session at once)  --url=<address> (the Cockpit or Core
 *           |  address to open, e.g. a production Core)  --no-open (do
 *           |  not open a browser; print the one-time link instead,
 *           |  good for 60 seconds, once)  --no-wait (do not stay to
 *           |  answer in this terminal).
 * ------------------------------------------------------------------
 */

import net from 'node:net';
import { c, mark, readEnv } from './lib.mjs';
import {
  askYesNo,
  cockpitAddress,
  confirmInTerminal,
  describeRequest,
  keyFileIn,
  noKeyHelp,
  openBrowser,
  pairUrl,
  readKeyFile,
} from './local-api.mjs';
import { composeEnv } from './runtime.mjs';

const args = process.argv.slice(2);
const flag = (name) => args.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
if (args.includes('--e2e')) process.env.ANCILE_PROFILE = 'e2e';

// The dev server may listen on localhost only (IPv6 ::1 on Windows), so `localhost` is what to try:
// it resolves to whichever address the server took, and it is the host the browser uses.
const reachable = (port) =>
  new Promise((resolve) => {
    const s = net.connect({ port, host: 'localhost' });
    s.once('connect', () => {
      s.destroy();
      resolve(true);
    });
    s.once('error', () => resolve(false));
    s.setTimeout(1_500, () => {
      s.destroy();
      resolve(false);
    });
  });

function fail(message) {
  console.log(`\n${mark.fail} ${c.bold('Could not connect this browser')}\n  ${message}\n`);
  process.exit(1);
}

const env = composeEnv(readEnv());
const file = keyFileIn(env.ANCILE_DATA_DIR);
const key = readKeyFile(file);
if (!key) fail(noKeyHelp(file));

const coreUrl = `http://127.0.0.1:${env.ANCILE_PORT}`;
// The Cockpit's dev address when it is running (it forwards the API to Core), else Core's own.
const cockpitUp = await reachable(Number(env.COCKPIT_PORT));
// A browser is opened on the Cockpit's own host name (cockpit-host in the data folder), never on localhost: a session
// cookie belongs to a name, and every other app on this computer shares localhost. Core and the dev server send a
// browser that opens localhost there anyway; opening the right address first saves the hop.
const where = cockpitAddress(
  flag('url') ?? (cockpitUp ? `http://localhost:${env.COCKPIT_PORT}` : coreUrl),
  env.ANCILE_DATA_DIR,
);

let url;
try {
  url = await pairUrl({ coreUrl, key, where });
} catch (e) {
  fail(e.message);
}

if (args.includes('--no-open')) {
  console.log(
    `\n${mark.ok} Open this address in the browser you want to connect. It works once, for 60 seconds:\n\n  ${url}\n`,
  );
} else if (await openBrowser(url)) {
  console.log(`\n${mark.ok} Opened your browser to connect it to NVX Ancile ${c.dim(`· ${where}`)}\n`);
} else {
  fail(
    'No browser could be opened from here. Run pnpm pair --no-open and open the address it prints yourself.',
  );
}

// The browser now waits for a confirm. Where a window is already connected, it asks there. On a fresh install
// (nothing connected yet) this terminal is where you answer.
if (process.stdin.isTTY && !args.includes('--no-wait') && !args.includes('--e2e')) {
  const outcome = await confirmInTerminal({
    coreUrl,
    key,
    ask: (r) =>
      askYesNo(
        `${mark.warn} A browser asks to be paired as you:\n    ${describeRequest(r)}.\n  The browser shows the same code. Pair it? [y/N] `,
      ),
  });
  const words = {
    confirmed: `${mark.ok} Paired. That browser can now act as you. Remove it any time in Settings, This computer, Paired browsers.`,
    declined: `${mark.ok} Declined. Nothing was paired.`,
    'in-browser': `${mark.ok} A browser is already connected, so answer there: NVX Ancile asks "Pair this browser?". It waits for two minutes.`,
    timeout: `${mark.warn} Nobody answered. Run pnpm pair again.`,
  };
  console.log(`\n${words[outcome]}\n`);
} else if (!args.includes('--no-wait') && !args.includes('--e2e')) {
  console.log(
    c.dim(
      '  Answer the request in NVX Ancile, in a window that is already connected. On a fresh install, run pnpm pair in a terminal to answer here.\n',
    ),
  );
}
