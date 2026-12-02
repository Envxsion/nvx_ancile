/**
 * ------------------------------------------------------------------
 *  Title    |  Reading the live lab's own command line
 *  Ref      |  live campaign · scripts/live-lab.mjs
 *  ID       |  tests
 * ------------------------------------------------------------------
 *  Purpose  |  A campaign scenario sometimes needs what the lab was
 *           |  started with (the Core address, the data folder, a log
 *           |  file, which Core hooks exist) and the lab's `ctx` does
 *           |  not carry it. These read the same arguments the lab
 *           |  does, so a scenario never guesses an address.
 *  How      |  `makeArgs(argv, env)` is pure, for the unit tests.
 *           |  `args` is the same thing over this process.
 *           |    --core-url      the stack under test (never typed here)
 *           |    --data-dir      its data folder (the install key lives there)
 *           |    --core-log      a file holding Core's JSON log, for the
 *           |                    "no thread text in logs" checks
 *           |    --local-model   a model on this computer, for the local halves
 *           |    --has a,b       Core hooks this build has (see hooks.mjs)
 *           |    --knowledge-down  Knowledge is stopped (by hand), for RX1
 *  Note     |  No network, no model.
 * ------------------------------------------------------------------
 */

export function makeArgs(argv = [], env = {}) {
  const opt = (name, fallback = '') => {
    const i = argv.indexOf(`--${name}`);
    if (i === -1) return fallback;
    const v = argv[i + 1];
    return v === undefined || v.startsWith('--') ? fallback : v;
  };
  const flag = (name) => argv.includes(`--${name}`);
  const list = (name, envName) =>
    `${opt(name, env[envName] ?? '')}`
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
  return {
    opt,
    flag,
    coreUrl: () => opt('core-url').replace(/\/+$/, ''),
    dataDir: () => opt('data-dir', 'data'),
    coreLog: () => opt('core-log') || null,
    localModel: () => opt('local-model') || null,
    knowledgeDown: () => flag('knowledge-down'),
    /** Hooks this Core build has, from `--has a,b` or CAMPAIGN_HAS. */
    has: () => list('has', 'CAMPAIGN_HAS'),
  };
}

export const args = makeArgs(process.argv.slice(2), process.env);
