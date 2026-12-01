// What the lab engine's environment holds when `pnpm start` runs it (agentEnv in scripts/runtime.mjs): the basics,
// its own two secrets, its config and its switches, and nothing of the services'. Made-up values only.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { agentEnv, systemEnv } from '../runtime.mjs';

// The same rule as ALWAYS_OUT in services/core/src/permissions/childEnv.ts, with a bare _KEY ending as well.
const SECRET_SHAPED =
  /^(ANCILE_|NVX_|PG[A-Z_]*$|POSTGRES_|DATABASE_URL$|CONTROLLER_(NODE_)?TOKEN$|AGENT_(ENGINE|GATEWAY)_TOKEN$|OPENCODE_SERVER_|.*(API_?KEY|ACCESS_KEY(_ID)?|SECRET(_KEY)?|AUTH_?TOKEN|_TOKEN|PASSWORD|PASSWD|CREDENTIALS?|PRIVATE_KEY|CLIENT_SECRET|_KEY)$)/i;

// Built from two pieces so no whole secret-shaped string sits in the file.
const piece = (name) => [name.toLowerCase(), 'value', '0001'].join('-');
const SERVICES = [
  'ANCILE_SERVICE_TOKEN',
  'ANCILE_SECRET_KEY',
  'DATABASE_URL',
  'CONTROLLER_TOKEN',
  'CONTROLLER_NODE_TOKEN',
  'POSTGRES_PASSWORD',
  'PGPASSWORD',
  'OPENAI_API_KEY',
  'GITHUB_TOKEN',
];

function withServiceSecrets(fn) {
  const before = Object.fromEntries(SERVICES.map((k) => [k, process.env[k]]));
  for (const k of SERVICES) process.env[k] = piece(k);
  try {
    return fn();
  } finally {
    for (const [k, v] of Object.entries(before)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
}

const launcherEnv = {
  AGENT_ENGINE_TOKEN: piece('AGENT_ENGINE_TOKEN'),
  AGENT_GATEWAY_TOKEN: piece('AGENT_GATEWAY_TOKEN'),
  ANCILE_PORT: '7700',
  ANCILE_DATA_DIR: 'data',
};

test('the lab holds exactly two secrets, the two the engine needs itself', () => {
  const env = withServiceSecrets(() => agentEnv(launcherEnv));
  assert.deepEqual(
    Object.keys(env)
      .filter((k) => SECRET_SHAPED.test(k))
      .sort(),
    ['ANCILE_GATEWAY_TOKEN', 'OPENCODE_SERVER_PASSWORD'],
  );
  assert.equal(env.OPENCODE_SERVER_PASSWORD, launcherEnv.AGENT_ENGINE_TOKEN);
  assert.equal(env.ANCILE_GATEWAY_TOKEN, launcherEnv.AGENT_GATEWAY_TOKEN);
});

test('none of the services secrets reaches the lab, under any name', () => {
  const env = withServiceSecrets(() => agentEnv(launcherEnv));
  const held = Object.values(env).join('\n');
  for (const k of SERVICES) {
    assert.equal(k in env, false, `${k} reached the lab`);
    assert.equal(held.includes(piece(k)), false, `the value of ${k} reached the lab`);
  }
  // The injected config names the gateway token by reference, never by value.
  assert.equal(env.OPENCODE_CONFIG_CONTENT.includes(launcherEnv.AGENT_GATEWAY_TOKEN), false);
  assert.match(env.OPENCODE_CONFIG_CONTENT, /\{env:ANCILE_GATEWAY_TOKEN\}/);
});

test('program lookup still works, no config folder runs code inside the engine, and config comes only from the launcher', () => {
  const env = withServiceSecrets(() => agentEnv(launcherEnv));
  assert.ok(Object.keys(env).some((k) => k.toLowerCase() === 'path'));
  assert.equal(env.OPENCODE_PURE, '1');
  assert.equal(env.OPENCODE_CONFIG_LOCKED, '1');
  assert.ok(env.OPENCODE_CONFIG_CONTENT);
  assert.equal(env.OPENCODE_DISABLE_PROJECT_CONFIG, '1');
});

test('no name the lab may take from the launcher looks like a secret', () => {
  const everything = Object.fromEntries(
    [...SERVICES, 'PATH', 'Path', 'USERPROFILE', 'TEMP', 'MY_APP_SETTING'].map((k) => [k, 'x']),
  );
  const taken = Object.keys(systemEnv(everything));
  assert.ok(taken.includes('PATH'));
  assert.deepEqual(
    taken.filter((k) => SECRET_SHAPED.test(k)),
    [],
  );
  assert.equal('MY_APP_SETTING' in systemEnv(everything), false);
});
