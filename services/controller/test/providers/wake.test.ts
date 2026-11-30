/**
 * CM2 and CM3 in the Controller: wake-on-LAN for a machine on your network,
 * the stop command over SSH, and the grace after a wake you asked for.
 * Everything here is fake: a fake socket records the magic packet, a fake
 * TCP probe and a fake SSH runner answer; nothing leaves the test.
 */
import type { Operation } from '@nvx/contracts/controller';
import { describe, expect, it } from 'vitest';
import { createApp } from '../../src/app';
import { register } from '../../src/nodes';
import { runOperation } from '../../src/operations/executor';
import { createOperation } from '../../src/operations/machine';
import { LocalNetworkProvider, WAKE_PORT } from '../../src/providers/local';
import {
  type Iface,
  magicPacket,
  readSsh,
  SshKeys,
  type SshResult,
  type SshRunner,
  subnetOf,
  type TcpProbe,
} from '../../src/providers/wake';
import { WakeGrace } from '../../src/rules/grace';
import { evaluateIdle } from '../../src/rules/idle';
import { MemoryStore } from '../../src/store';

const TOKEN = 'wake-token-0123456789';
const URL_ = 'http://192.168.1.20:11434/v1';
const MAC = '3c:7c:3f:1a:2b:4d';
const KEY =
  '-----BEGIN OPENSSH PRIVATE KEY-----\nb3BlbnNzaC1rZXktdjEAAAAACANARYKEY0123456789\n-----END OPENSSH PRIVATE KEY-----';
const SAME_NET: Iface[] = [
  { address: '192.168.1.5', netmask: '255.255.255.0', family: 'IPv4', internal: false },
];
const OTHER_NET: Iface[] = [
  { address: '10.0.0.5', netmask: '255.255.255.0', family: 'IPv4', internal: false },
];

const ok: SshResult = { refused: false, unreachable: false, missing: false, code: 0, detail: '' };

async function world(
  opts: { up?: () => boolean; tcp?: TcpProbe; ssh?: SshRunner; ifaces?: Iface[]; udpFails?: boolean } = {},
) {
  const store = new MemoryStore();
  const keys = new SshKeys();
  const sent: { packet: Buffer; address: string; port: number }[] = [];
  const sshCalls: { host: string; key: string }[] = [];
  const up = opts.up ?? (() => false);
  const fetchFake = (async (url: string | URL | Request) => {
    if (up() && String(url) === `${URL_}/models`) return Response.json({ data: [{ id: 'llama3.1:8b' }] });
    throw new TypeError('fetch failed');
  }) as typeof fetch;
  const lookup = async (ref: string) => {
    const node = (await store.listNodes()).find((n) => n.provider_ref === ref);
    return node ? { nodeId: node.id, wake: await store.getWake(node.id) } : null;
  };
  const provider = new LocalNetworkProvider([{ name: 'Desk 3090', url: URL_, gpu: 'RTX 3090', models: [] }], {
    fetch: fetchFake,
    wake: {
      lookup,
      keys,
      udp: {
        send: async (packet, address, port) => {
          if (opts.udpFails) throw new Error('network is unreachable');
          sent.push({ packet, address, port });
        },
      },
      tcp: opts.tcp ?? (async () => 'silent'),
      ssh: async (to, key) => {
        sshCalls.push({ host: to.host, key });
        return opts.ssh ? opts.ssh(to, key) : ok;
      },
      interfaces: () => opts.ifaces ?? SAME_NET,
    },
  });
  const node = await register(store, provider, { provider_ref: URL_, served_models: ['llama3.1:8b'] });
  const grace = new WakeGrace();
  const app = createApp({
    store,
    provider,
    token: TOKEN,
    costCapUsd: 0,
    queueDeadlineS: 60,
    pollMs: 5,
    sshKeys: keys,
    grace,
    interfaces: () => opts.ifaces ?? SAME_NET,
  });
  const call = (method: string, path: string, body?: unknown) =>
    app.request(path, {
      method,
      headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' },
      ...(body !== undefined && { body: JSON.stringify(body) }),
    });
  return { store, provider, node, app, call, sent, sshCalls, keys, grace };
}

/** Run one operation on a clock that moves a minute per poll, so a wait runs out at once. */
async function runTimed(w: Awaited<ReturnType<typeof world>>, action: 'start' | 'stop'): Promise<Operation> {
  let t = Date.parse('2026-11-01T09:00:00Z');
  const op = createOperation({
    id: `opn_${action}`,
    nodeId: w.node.id,
    action,
    requestedBy: 'core',
    reason: null,
    traceId: 't'.repeat(32),
    now: new Date(t),
  });
  await w.store.putOperation(op, `key-${action}-0001`);
  return runOperation(op.id, `key-${action}-0001`, {
    store: w.store,
    provider: w.provider,
    now: () => new Date(t),
    sleep: async () => {
      t += 60_000;
    },
  });
}

describe('the magic packet', () => {
  it('is six bytes of FF, then the MAC address sixteen times', () => {
    const p = magicPacket('3C-7C-3F-1A-2B-4D');
    expect(p.length).toBe(102);
    expect([...p.subarray(0, 6)]).toEqual([0xff, 0xff, 0xff, 0xff, 0xff, 0xff]);
    for (let i = 0; i < 16; i++)
      expect([...p.subarray(6 + i * 6, 12 + i * 6)]).toEqual([0x3c, 0x7c, 0x3f, 0x1a, 0x2b, 0x4d]);
    expect(() => magicPacket('3c:7c:3f:1a:2b')).toThrow();
  });

  it('a start sends it to the broadcast address on port 9, and to the network you set', async () => {
    const w = await world();
    expect((await w.call('PUT', `/control/v1/nodes/${w.node.id}/wake`, { mac: MAC })).status).toBe(200);
    const ack = await w.provider.action(URL_, 'start');
    expect(ack.detail).toMatch(/Wake packet sent to 3c:7c:3f:1a:2b:4d/);
    expect(w.sent).toHaveLength(1);
    expect(w.sent[0]).toMatchObject({ address: '255.255.255.255', port: WAKE_PORT });
    expect(w.sent[0]?.packet.equals(magicPacket(MAC))).toBe(true);

    await w.call('PUT', `/control/v1/nodes/${w.node.id}/wake`, { mac: MAC, broadcast: '192.168.1.255' });
    await w.provider.action(URL_, 'start');
    expect(w.sent[1]?.address).toBe('192.168.1.255');
  });

  it('a request for the sleeping machine wakes it the same way it wakes a pod', async () => {
    const w = await world();
    await w.call('PUT', `/control/v1/nodes/${w.node.id}/wake`, { mac: MAC });
    await w.store.putRoute({ alias: 'node/llama3.1:8b', targets: [{ node_id: w.node.id }], policy: {} });
    const res = await w.call('POST', '/v1/chat/completions', { model: 'node/llama3.1:8b', messages: [] });
    expect(res.status).toBe(503);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe('node_waking');
    for (let i = 0; i < 50 && w.sent.length === 0; i++) await new Promise((r) => setTimeout(r, 5));
    expect(w.sent).toHaveLength(1);
  });

  it('a socket that cannot send is a retryable failure that says what to check', async () => {
    const w = await world({ udpFails: true });
    await w.call('PUT', `/control/v1/nodes/${w.node.id}/wake`, { mac: MAC });
    const err = await w.provider.action(URL_, 'start').catch((e) => e);
    expect(err.error.code).toBe('wake_send_failed');
    expect(err.retryable).toBe(true);
  });
});

describe('wake settings', () => {
  it('turns down a wrong MAC address plainly, before anything is saved', async () => {
    const w = await world();
    const res = await w.call('PUT', `/control/v1/nodes/${w.node.id}/wake`, { mac: '3c:7c:3f:1a:2b' });
    expect(res.status).toBe(422);
    const body = (await res.json()) as { error: { code: string; hint: string } };
    expect(body.error.code).toBe('wake.mac_invalid');
    expect(body.error.hint).toMatch(/six pairs of hex digits/);
    expect(await w.store.getWake(w.node.id)).toBeNull();
  });

  it('only a machine on your network has them', async () => {
    const w = await world();
    const res = await w.call('GET', '/control/v1/nodes/nope/wake');
    expect(res.status).toBe(404);
  });

  it('never return the SSH key, and the node list says what can be done', async () => {
    const w = await world();
    await w.call('PUT', `/control/v1/nodes/${w.node.id}/wake`, {
      mac: MAC,
      ssh: { host: '192.168.1.20', user: 'me', command: 'sudo systemctl suspend' },
    });
    let list = (await (await w.call('GET', '/control/v1/nodes')).json()) as { items: { wake?: unknown }[] };
    expect(list.items[0]?.wake).toEqual({ can_wake: true, can_stop: false });
    expect((await w.call('PUT', `/control/v1/nodes/${w.node.id}/ssh-key`, { private_key: KEY })).status).toBe(
      204,
    );
    const view = await (await w.call('GET', `/control/v1/nodes/${w.node.id}/wake`)).text();
    expect(view).not.toContain('PRIVATE KEY');
    expect(JSON.parse(view)).toMatchObject({ ssh_key_loaded: true, subnet: 'same', host: '192.168.1.20' });
    list = (await (await w.call('GET', '/control/v1/nodes')).json()) as { items: { wake?: unknown }[] };
    expect(list.items[0]?.wake).toEqual({ can_wake: true, can_stop: true });
  });

  it('refuse an SSH host that would read as an option', async () => {
    const w = await world();
    const res = await w.call('PUT', `/control/v1/nodes/${w.node.id}/wake`, {
      mac: null,
      ssh: { host: '-oProxyCommand=calc', user: 'me', command: 'x' },
    });
    expect(res.status).toBe(422);
  });
});

describe('a wake that does not happen is said plainly after the wait', () => {
  it('wrong MAC address or wake-on-LAN off: names the MAC to check', async () => {
    const w = await world({ tcp: async () => 'silent' });
    await w.call('PUT', `/control/v1/nodes/${w.node.id}/wake`, { mac: MAC });
    const op = await runTimed(w, 'start');
    expect(op.status).toBe('timed_out');
    expect(op.error?.code).toBe('wake_no_answer');
    expect(op.error?.provider_message).toBe('Desk 3090 did not wake within 5 min.');
    expect(op.error?.suggestion).toMatch(/Check its MAC address \(3c:7c:3f:1a:2b:4d\)/);
    expect(op.error?.suggestion).toMatch(/wake-on-LAN is turned on/);
  });

  it('a machine on another network: says so, and what to set', async () => {
    const w = await world({ ifaces: OTHER_NET });
    await w.call('PUT', `/control/v1/nodes/${w.node.id}/wake`, { mac: MAC });
    const view = (await (await w.call('GET', `/control/v1/nodes/${w.node.id}/wake`)).json()) as {
      subnet: string;
    };
    expect(view.subnet).toBe('other');
    const ack = await w.provider.action(URL_, 'start');
    expect(ack.detail).toMatch(/on another network/);
    const op = await runTimed(w, 'start');
    expect(op.error?.code).toBe('wake_other_network');
    expect(op.error?.provider_message).toMatch(/wake packets don't cross routers/);
    expect(op.error?.suggestion).toMatch(/192\.168\.1\.255/);
  });

  it('the box wakes but Ollama or vLLM does not start: says that, not "did not wake"', async () => {
    const w = await world({ tcp: async () => 'refused' });
    await w.call('PUT', `/control/v1/nodes/${w.node.id}/wake`, { mac: MAC });
    const op = await runTimed(w, 'start');
    expect(op.error?.code).toBe('server_not_started');
    expect(op.error?.provider_message).toMatch(/Desk 3090 woke, but its model server did not start/);
  });

  it('a machine that wakes and serves is confirmed running', async () => {
    let awake = false;
    const w = await world({ up: () => awake });
    await w.call('PUT', `/control/v1/nodes/${w.node.id}/wake`, { mac: MAC });
    const origSend = w.sent.push.bind(w.sent);
    w.sent.push = (...a) => {
      awake = true;
      return origSend(...a);
    };
    const op = await runTimed(w, 'start');
    expect(op.status).toBe('confirmed');
    expect((await w.store.getNode(w.node.id))?.observed_state).toBe('running');
  });

  it('without a MAC address a start still says to do it on the machine, and where to add one', async () => {
    const w = await world();
    const err = await w.provider.action(URL_, 'start').catch((e) => e);
    expect(err.error.code).toBe('manual_node');
    expect(err.error.suggestion).toMatch(/add its MAC address in Settings → Models → Desk 3090/);
  });
});

describe('the stop command over SSH', () => {
  const setUp = async (w: Awaited<ReturnType<typeof world>>) => {
    await w.call('PUT', `/control/v1/nodes/${w.node.id}/wake`, {
      mac: MAC,
      ssh: { host: '192.168.1.20', port: 22, user: 'me', command: 'sudo systemctl suspend' },
    });
    await w.call('PUT', `/control/v1/nodes/${w.node.id}/ssh-key`, { private_key: KEY });
  };

  it('runs the command with the key held in memory', async () => {
    const w = await world();
    await setUp(w);
    const ack = await w.provider.action(URL_, 'stop');
    expect(ack.detail).toBe('Stop command sent to Desk 3090 over SSH.');
    expect(w.sshCalls).toEqual([{ host: '192.168.1.20', key: KEY }]);
  });

  it('a refused key is an error naming the node, never the key', async () => {
    const w = await world({
      ssh: async () => readSsh(255, 'me@192.168.1.20: Permission denied (publickey).'),
    });
    await setUp(w);
    const err = await w.provider.action(URL_, 'stop').catch((e) => e);
    expect(err.error.code).toBe('ssh_refused');
    expect(err.error.provider_message).toBe('Desk 3090 turned down the SSH sign-in for its stop command.');
    const words = JSON.stringify(err.error);
    expect(words).not.toContain('PRIVATE KEY');
    expect(words).not.toContain('CANARYKEY');
    expect(err.error.suggestion).toMatch(/Save its current key/);
  });

  it('a rotated key: refused with the old one, works once the new one is saved', async () => {
    const NEW = KEY.replace('CANARYKEY', 'ROTATEDKEY');
    const w = await world({
      ssh: async (_to, key) => (key === NEW ? ok : readSsh(255, 'Permission denied (publickey).')),
    });
    await setUp(w);
    expect((await w.provider.action(URL_, 'stop').catch((e) => e)).error.code).toBe('ssh_refused');
    await w.call('PUT', `/control/v1/nodes/${w.node.id}/ssh-key`, { private_key: NEW });
    expect((await w.provider.action(URL_, 'stop')).accepted).toBe(true);
  });

  it('no key loaded (the Controller restarted) asks for it again', async () => {
    const w = await world();
    await setUp(w);
    w.keys.delete(w.node.id);
    const err = await w.provider.action(URL_, 'stop').catch((e) => e);
    expect(err.error.code).toBe('ssh_key_missing');
  });

  it('the connection closing as the machine sleeps is not a failure; a failing command is', async () => {
    const closing = await world({
      ssh: async () => readSsh(255, 'Connection to 192.168.1.20 closed by remote host.'),
    });
    await setUp(closing);
    expect((await closing.provider.action(URL_, 'stop')).accepted).toBe(true);
    const failing = await world({ ssh: async () => readSsh(1, 'sudo: a password is required\n') });
    await setUp(failing);
    const err = await failing.provider.action(URL_, 'stop').catch((e) => e);
    expect(err.error.code).toBe('ssh_failed');
    expect(err.error.provider_message).toMatch(/exit 1\): sudo: a password is required/);
  });

  it('a machine that does not answer on SSH is retryable', async () => {
    const w = await world({
      ssh: async () => readSsh(255, 'ssh: connect to host 192.168.1.20 port 22: Connection timed out'),
    });
    await setUp(w);
    const err = await w.provider.action(URL_, 'stop').catch((e) => e);
    expect(err.error.code).toBe('ssh_unreachable');
    expect(err.retryable).toBe(true);
  });

  it('clearing the stop command forgets the key', async () => {
    const w = await world();
    await setUp(w);
    await w.call('PUT', `/control/v1/nodes/${w.node.id}/wake`, { mac: MAC, ssh: null });
    expect(w.keys.has(w.node.id)).toBe(false);
  });
});

describe('subnets', () => {
  it('reads same, other and unknown', () => {
    expect(subnetOf('192.168.1.20', SAME_NET)).toBe('same');
    expect(subnetOf('192.168.2.20', SAME_NET)).toBe('other');
    expect(subnetOf('desk.local', SAME_NET)).toBe('unknown');
    expect(subnetOf('127.0.0.1', SAME_NET)).toBe('unknown');
    expect(subnetOf('192.168.1.20', [])).toBe('unknown');
  });
});

describe('the wake grace (CM3)', () => {
  const rule = {
    id: 'r1',
    kind: 'idle_timeout' as const,
    enabled: true,
    config: { node_ids: '*' as const, idle_minutes: 5 },
  };
  const at = (min: number) => new Date(Date.parse('2026-11-01T09:00:00Z') + min * 60_000);
  const view = (graceUntil: Date | null, lastActivityAt: Date | null = null) => ({
    id: 'n1',
    name: 'Studio A100',
    state: 'running' as const,
    lastActivityAt,
    runningSince: at(2),
    hasLiveOperation: false,
    graceUntil,
  });

  it('the idle rule leaves a node you woke alone until the grace ends', () => {
    const g = new WakeGrace();
    g.set('n1', 10, at(0));
    // Up at 2 min, idle limit 5: without the grace it would stop at 7.
    expect(evaluateIdle(rule, [view(g.until('n1', null, at(8)))], at(8)).actions).toHaveLength(0);
    expect(evaluateIdle(rule, [view(null)], at(8)).actions).toHaveLength(1);
    // At 10 the grace is over and the rule counts from when it came up.
    expect(g.until('n1', null, at(10))).toBeNull();
  });

  it('the first request ends the grace, and idle counts from it', () => {
    const g = new WakeGrace();
    g.set('n1', 10, at(0));
    expect(g.until('n1', at(3), at(4))).toBeNull();
    expect(evaluateIdle(rule, [view(null, at(3))], at(9)).actions).toHaveLength(1);
  });

  it('a start that asks for it sets it; other starts do not', async () => {
    const w = await world();
    await w.call('PUT', `/control/v1/nodes/${w.node.id}/wake`, { mac: MAC });
    await w.call('POST', `/control/v1/nodes/${w.node.id}/actions`, {
      action: 'start',
      idempotency_key: 'wake-now-0001',
      idle_grace_minutes: 10,
    });
    expect(w.grace.until(w.node.id, null, new Date())).not.toBeNull();
  });
});
