/**
 * ------------------------------------------------------------------
 *  Title    |  Wake now and wake settings in Core, against a fake Controller
 *  Ref      |  roadmap CM3, CM2 · compute/wake.ts
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Prove the "Wake now" line is built only from the node's
 *           |  own numbers, that nothing wakes without a click, that the
 *           |  cap asks first, that a private notebook only sees local
 *           |  machines, and that an SSH key is never sent back or logged.
 *  How      |  A scripted ControllerClient answers by path; every send is
 *           |  kept. No network, no real node, no money.
 * ------------------------------------------------------------------
 */

import { randomBytes } from 'node:crypto';
import { AncileError } from '@nvx/contracts';
import type { ComputeNode, Operation, Rule } from '@nvx/contracts/controller';
import { medianStartSeconds, wakeEstimateUsd } from '@nvx/contracts/wake';
import { describe, expect, it } from 'vitest';
import type { ControllerClient } from '../../src/compute/controller';
import {
  lineFor,
  saveWakeSettings,
  sshKeySecret,
  wakeKeySync,
  wakeLines,
  wakeNow,
  wakeSettings,
} from '../../src/compute/wake';
import { MemorySecretStore, SecretBox } from '../../src/secrets';
import { testOwnerAction } from '../support/ownerAction';
import { node } from './fake-controller';

const NOW = Date.parse('2026-11-02T10:00:00Z');
const iso = (s: number) => new Date(NOW - s * 1000).toISOString();
const op = (over: Partial<Operation> & { id: string }): Operation => ({
  node_id: 'n1',
  action: 'start',
  status: 'confirmed',
  timeline: [],
  requested_by: 'user',
  reason: null,
  error: null,
  trace_id: 't',
  created_at: iso(1000),
  updated_at: iso(880), // 120 s
  ...over,
});
const idle = (minutes: number, ids: '*' | string[] = '*'): Rule =>
  ({
    id: 'r1',
    kind: 'idle_timeout',
    enabled: true,
    config: { node_ids: ids, idle_minutes: minutes },
  }) as Rule;

class Scripted implements ControllerClient {
  configured = true;
  nodes: ComputeNode[] = [];
  ops: Operation[] = [];
  rules: Rule[] = [];
  cost = { total_to_date: 0, cap: null as number | null };
  wake: Record<string, unknown> = { mac: null, broadcast: null, ssh: null, ssh_key_loaded: false };
  sent: { method: string; path: string; body?: unknown }[] = [];
  async get<T>(path: string): Promise<T> {
    if (path === '/nodes') return { items: this.nodes } as T;
    if (path === '/rules') return { items: this.rules } as T;
    if (path === '/costs') return { month: '2026-11', nodes: [], projected_total: 0, ...this.cost } as T;
    if (/\/operations/.test(path)) return { items: this.ops } as T;
    if (/\/wake$/.test(path)) return this.wake as T;
    throw new Error(`no GET ${path}`);
  }
  async send<T>(method: 'POST' | 'PUT' | 'DELETE', path: string, body?: unknown): Promise<T> {
    this.sent.push({ method, path, body });
    if (method === 'PUT' && /\/wake$/.test(path)) this.wake = { ...this.wake, ...(body as object) };
    return { operation_id: 'op-new' } as T;
  }
  async raw(): Promise<Response> {
    throw new Error('no');
  }
}

const sleeping = (over: Partial<ComputeNode> = {}) =>
  node({ id: 'n1', observed_state: 'stopped', served_models: ['llama'], ...over });
const memStore = () => new MemorySecretStore(new SecretBox(randomBytes(32).toString('base64')));
const MODEL = 'node/llama';
const click = { nearCapOk: false, privateThread: false };

describe('the wake line shows only what the node knows', () => {
  it('start time is the middle of its own confirmed starts; failed starts do not count', () => {
    expect(medianStartSeconds([])).toBeNull();
    expect(
      medianStartSeconds([
        op({ id: 'a' }),
        op({ id: 'b', created_at: iso(500), updated_at: iso(300) }),
        op({ id: 'c', status: 'failed', created_at: iso(10), updated_at: iso(9) }),
        op({ id: 'd', action: 'stop' }),
      ]),
    ).toBe(160);
  });

  it('a priced node with a start time and an idle rule has an estimate', () => {
    const l = lineFor(sleeping({ hourly_rate: 0.79 }), [op({ id: 'a' })], [idle(10)], null, NOW);
    expect(l.state).toBe('asleep');
    expect(l.start_s).toBe(120);
    expect(l.idle_minutes).toBe(10);
    // 120 s plus 10 min is 720 s, at $0.79 an hour
    expect(l.estimate_usd).toBe(0.16);
  });

  it('no past start, or no idle rule: the estimate is null, never a guess', () => {
    expect(lineFor(sleeping(), [], [idle(10)], null, NOW).estimate_usd).toBeNull();
    expect(lineFor(sleeping(), [op({ id: 'a' })], [], null, NOW).estimate_usd).toBeNull();
    expect(wakeEstimateUsd(0.5, null, 10, 10)).toBeNull();
  });

  it('a machine on your network costs nothing', () => {
    const l = lineFor(
      sleeping({ provider: 'local', hourly_rate: 9, wake: { can_wake: true, can_stop: false } }),
      [],
      [],
      null,
      NOW,
    );
    expect(l.local).toBe(true);
    expect(l.estimate_usd).toBe(0);
    expect(l.can_wake).toBe(true);
  });

  it('a local machine with no MAC address cannot be woken from here', () => {
    expect(lineFor(sleeping({ id: 'n1', provider: 'local' }), [], [], null, NOW).can_wake).toBe(false);
  });

  it('the idle rule that covers this node is the one used; a rule for other nodes is not', () => {
    const l = lineFor(sleeping(), [op({ id: 'a' })], [idle(5, ['other']), idle(30)], null, NOW);
    expect(l.idle_minutes).toBe(30);
  });

  it('a fresh failed wake says what happened; an old one is history', () => {
    const failed = op({
      id: 'f',
      status: 'timed_out',
      updated_at: iso(60),
      error: {
        code: 'wake_no_answer',
        provider_message: 'Desk did not wake within 5 min.',
        suggestion: 'Check its MAC address.',
      },
    });
    const l = lineFor(sleeping(), [failed], [], null, NOW);
    expect(l.state).toBe('failed');
    expect(l.failure).toEqual({ title: 'Desk did not wake within 5 min.', hint: 'Check its MAC address.' });
    expect(lineFor(sleeping(), [{ ...failed, updated_at: iso(3 * 3600) }], [], null, NOW).state).toBe(
      'asleep',
    );
  });

  it('a start in flight reads as waking and carries its operation', () => {
    const l = lineFor(sleeping(), [op({ id: 'live', status: 'in_progress' })], [], null, NOW);
    expect(l.state).toBe('waking');
    expect(l.operation_id).toBe('live');
  });
});

describe('near the cost cap', () => {
  const ops = [op({ id: 'a' })];
  it('says so when this wake would reach 80% of the cap, and over when it is spent', () => {
    const near = lineFor(sleeping({ hourly_rate: 1 }), ops, [idle(60)], { total_to_date: 7.9, cap: 10 }, NOW);
    expect(near.cap).toMatchObject({ near: true, over: false });
    const over = lineFor(sleeping({ hourly_rate: 1 }), ops, [idle(60)], { total_to_date: 10, cap: 10 }, NOW);
    expect(over.cap).toMatchObject({ near: true, over: true });
    const far = lineFor(sleeping({ hourly_rate: 1 }), ops, [idle(10)], { total_to_date: 1, cap: 10 }, NOW);
    expect(far.cap?.near).toBe(false);
  });

  it('a free machine is never near the cap', () => {
    const l = lineFor(sleeping({ id: 'n1', provider: 'local' }), [], [], { total_to_date: 99, cap: 10 }, NOW);
    expect(l.cap?.near).toBe(false);
  });

  it('wakeNow refuses without near_cap_ok and starts with it', async () => {
    const c = new Scripted();
    c.nodes = [sleeping({ hourly_rate: 1 })];
    c.ops = [op({ id: 'a' })];
    c.rules = [idle(60)];
    c.cost = { total_to_date: 9, cap: 10 };
    const err = await wakeNow(c, 'n1', click).catch((e) => e);
    expect(err).toBeInstanceOf(AncileError);
    expect(err.code).toBe('compute.wake_near_cap');
    expect(c.sent).toHaveLength(0);
    await wakeNow(c, 'n1', { ...click, nearCapOk: true });
    expect(c.sent).toHaveLength(1);
  });
});

describe('a wake needs a click', () => {
  it('listing the lines never sends anything', async () => {
    const c = new Scripted();
    c.nodes = [sleeping()];
    const lines = await wakeLines(c, [MODEL], { privateThread: false });
    expect(lines).toHaveLength(1);
    expect(c.sent).toHaveLength(0);
  });

  it('only sleeping nodes that serve the thread models are listed', async () => {
    const c = new Scripted();
    c.nodes = [
      sleeping({ id: 'a' }),
      sleeping({ id: 'b', served_models: ['other'] }),
      node({ id: 'c', observed_state: 'running', served_models: ['llama'] }),
    ];
    expect((await wakeLines(c, [MODEL], { privateThread: false })).map((l) => l.node_id)).toEqual(['a']);
    expect(await wakeLines(c, [], { privateThread: false })).toEqual([]);
  });

  it('an unconfigured Controller lists nothing', async () => {
    const c = new Scripted();
    c.configured = false;
    expect(await wakeLines(c, [MODEL], { privateThread: false })).toEqual([]);
  });

  it('a click starts it once with the wake grace; a second click returns the same start', async () => {
    const c = new Scripted();
    c.nodes = [sleeping()];
    const out = await wakeNow(c, 'n1', click);
    expect(out.operation_id).toBe('op-new');
    expect(c.sent[0]).toMatchObject({
      method: 'POST',
      path: '/nodes/n1/actions',
      body: { action: 'start', idle_grace_minutes: 10 },
    });
    c.ops = [op({ id: 'live', status: 'in_progress' })];
    expect((await wakeNow(c, 'n1', click)).operation_id).toBe('live');
    expect(c.sent).toHaveLength(1);
  });

  it('an unknown node is a plain error', async () => {
    await expect(wakeNow(new Scripted(), 'zz', click)).rejects.toMatchObject({ code: 'node.not_found' });
  });
});

describe('private notebooks', () => {
  it('see and wake only machines on your network', async () => {
    const c = new Scripted();
    c.nodes = [
      sleeping({ id: 'pod' }),
      sleeping({ id: 'box', provider: 'local', wake: { can_wake: true, can_stop: false } }),
    ];
    expect((await wakeLines(c, [MODEL], { privateThread: true })).map((l) => l.node_id)).toEqual(['box']);
    await expect(wakeNow(c, 'pod', { nearCapOk: true, privateThread: true })).rejects.toMatchObject({
      code: 'compute.private',
    });
    expect(c.sent).toHaveLength(0);
    await wakeNow(c, 'box', { nearCapOk: false, privateThread: true });
    expect(c.sent).toHaveLength(1);
  });

  it('a local machine without a MAC address is refused with what to do', async () => {
    const c = new Scripted();
    c.nodes = [sleeping({ id: 'n1', provider: 'local' })];
    await expect(wakeNow(c, 'n1', click)).rejects.toMatchObject({ code: 'compute.wake_manual' });
  });
});

describe('wake settings and the SSH key', () => {
  const KEY = '-----BEGIN OPENSSH PRIVATE KEY-----\nSECRETBODY\n-----END OPENSSH PRIVATE KEY-----';
  const ssh = { host: '192.168.1.20', port: 22, user: 'me', command: 'sudo systemctl suspend' };
  const MAC = '3c:7c:3f:1a:2b:4d';

  it('a bad MAC address is said plainly, and nothing is saved', async () => {
    const c = new Scripted();
    await expect(
      saveWakeSettings(c, memStore(), 'n1', { mac: 'nope' }, testOwnerAction()),
    ).rejects.toMatchObject({ code: 'wake.mac_invalid' });
    expect(c.sent).toHaveLength(0);
  });

  it('something that is not a key is refused without echoing it', async () => {
    const c = new Scripted();
    const err = await saveWakeSettings(
      c,
      memStore(),
      'n1',
      { mac: MAC, ssh, private_key: 'hunter2-not-a-key' },
      testOwnerAction(),
    ).catch((e) => e);
    expect(err.code).toBe('compute.ssh_key_invalid');
    expect(JSON.stringify(err)).not.toContain('hunter2');
    expect(c.sent).toHaveLength(0);
  });

  it('the key goes to the secret store and the Controller, and is never in the settings read back', async () => {
    const c = new Scripted();
    const s = memStore();
    const view = await saveWakeSettings(c, s, 'n1', { mac: MAC, ssh, private_key: KEY }, testOwnerAction());
    expect(await s.get(sshKeySecret('n1'))).toBe(KEY);
    expect(view.key_saved).toBe(true);
    expect(JSON.stringify(view)).not.toContain('SECRETBODY');
    const put = c.sent.find((x) => x.path === '/nodes/n1/wake');
    expect(JSON.stringify(put)).not.toContain('SECRETBODY');
    expect(c.sent.find((x) => x.path === '/nodes/n1/ssh-key')?.body).toEqual({ private_key: KEY });
  });

  it('saving again without a key keeps the saved one; a rotated key is a new paste', async () => {
    const c = new Scripted();
    const s = memStore();
    await saveWakeSettings(c, s, 'n1', { mac: MAC, ssh, private_key: KEY }, testOwnerAction());
    await saveWakeSettings(c, s, 'n1', { mac: MAC, ssh }, testOwnerAction());
    expect(await s.get(sshKeySecret('n1'))).toBe(KEY);
    const rotated = KEY.replace('SECRETBODY', 'ROTATED');
    await saveWakeSettings(c, s, 'n1', { mac: MAC, ssh, private_key: rotated }, testOwnerAction());
    expect(await s.get(sshKeySecret('n1'))).toBe(rotated);
  });

  it('removing the stop command removes the key', async () => {
    const c = new Scripted();
    const s = memStore();
    await saveWakeSettings(c, s, 'n1', { mac: MAC, ssh, private_key: KEY }, testOwnerAction());
    await saveWakeSettings(c, s, 'n1', { mac: MAC, ssh: null }, testOwnerAction());
    expect(await s.get(sshKeySecret('n1'))).toBeUndefined();
    expect(c.sent.some((x) => x.method === 'DELETE' && x.path === '/nodes/n1/ssh-key')).toBe(true);
  });

  it('the Controller gets a saved key back after a restart, and only when it lacks it', async () => {
    const c = new Scripted();
    const s = memStore();
    c.nodes = [sleeping({ id: 'n1', provider: 'local' })];
    c.wake = { mac: null, broadcast: null, ssh, ssh_key_loaded: false };
    await s.set(sshKeySecret('n1'), KEY, testOwnerAction());
    const sync = wakeKeySync(c, s);
    await sync();
    expect(c.sent.filter((x) => x.path === '/nodes/n1/ssh-key')).toHaveLength(1);
    c.sent.length = 0;
    c.wake = { ...c.wake, ssh_key_loaded: true };
    await sync();
    expect(c.sent).toHaveLength(0);
    expect((await wakeSettings(c, s, 'n1')).key_saved).toBe(true);
  });
});
