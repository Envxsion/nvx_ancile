/**
 * ------------------------------------------------------------------
 *  Title    |  Wake-on-LAN and the SSH stop command
 *  Ref      |  DESIGN.md §7.3 · roadmap CM2
 *  ID       |  controller
 * ------------------------------------------------------------------
 *  Purpose  |  The few pieces of I/O that let NVX Ancile power a box on
 *           |  your network on and off: the magic packet, a check that
 *           |  the box shares a network with the Controller, a probe
 *           |  that tells "machine up, server down" from "machine off",
 *           |  and the stop command over SSH.
 *  How      |  Each is an interface with one real implementation here
 *           |  (dgram, net, the system ssh) so tests pass fakes: no
 *           |  packet, socket or SSH session leaves a test.
 *  Note     |  The SSH key lives only in memory (SshKeys) and, for the
 *           |  length of one command, in a 0600 file in a private temp
 *           |  folder that is removed after. It is never logged, never
 *           |  put in an error, and never returned by any route.
 * ------------------------------------------------------------------
 */

import { spawn } from 'node:child_process';
import { createSocket } from 'node:dgram';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { connect } from 'node:net';
import { networkInterfaces, tmpdir } from 'node:os';
import { join } from 'node:path';
import { MAC_ADDRESS, type WakeSsh } from '@nvx/contracts/controller';

/** What a local node needs to be woken and put to sleep (the key is kept apart). */
export interface LocalWake {
  mac: string | null;
  broadcast: string | null;
  ssh: WakeSsh | null;
}

/* ---- The magic packet ---------------------------------------------------- */

/** Six bytes of 0xFF, then the six bytes of the MAC address sixteen times: 102 bytes. */
export function magicPacket(mac: string): Buffer {
  if (!MAC_ADDRESS.test(mac)) throw new Error('not a MAC address');
  const bytes = Buffer.from(mac.replace(/[:-]/g, ''), 'hex');
  const out = Buffer.alloc(6 + 16 * 6, 0xff);
  for (let i = 0; i < 16; i++) bytes.copy(out, 6 + i * 6);
  return out;
}

/** Sends one UDP datagram with broadcast allowed. */
export interface UdpSender {
  send(packet: Buffer, address: string, port: number): Promise<void>;
}

export const realUdp: UdpSender = {
  send: (packet, address, port) =>
    new Promise((resolve, reject) => {
      const socket = createSocket('udp4');
      socket.once('error', (err) => {
        socket.close();
        reject(err);
      });
      socket.bind(() => {
        socket.setBroadcast(true);
        socket.send(packet, port, address, (err) => {
          socket.close();
          if (err) reject(err);
          else resolve();
        });
      });
    }),
};

/* ---- Same network or not -------------------------------------------------- */

export interface Iface {
  address: string;
  netmask: string;
  family: string;
  internal: boolean;
}

export const realInterfaces = (): Iface[] =>
  Object.values(networkInterfaces())
    .flat()
    .filter((i): i is NonNullable<typeof i> => !!i)
    .map((i) => ({ address: i.address, netmask: i.netmask, family: String(i.family), internal: i.internal }));

const IPV4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;
const toInt = (ip: string): number | null => {
  const m = IPV4.exec(ip);
  if (!m) return null;
  const parts = m.slice(1).map(Number);
  if (parts.some((p) => p > 255)) return null;
  return parts.reduce((a, p) => ((a << 8) | p) >>> 0, 0);
};

/**
 * Whether `host` sits on a network the Controller is on. A name (not an
 * address) or a loopback address can't be judged: 'unknown'.
 */
export function subnetOf(host: string | null, ifaces: Iface[]): 'same' | 'other' | 'unknown' {
  const ip = host ? toInt(host) : null;
  if (ip === null || host?.startsWith('127.')) return 'unknown';
  const mine = ifaces.filter((i) => i.family === 'IPv4' && !i.internal);
  if (mine.length === 0) return 'unknown';
  for (const i of mine) {
    const a = toInt(i.address);
    const m = toInt(i.netmask);
    if (a !== null && m !== null && (a & m) >>> 0 === (ip & m) >>> 0) return 'same';
  }
  return 'other';
}

/** The host part of a node's URL. */
export function hostOf(url: string): { host: string; port: number } | null {
  try {
    const u = new URL(url);
    const port = Number(u.port) || (u.protocol === 'https:' ? 443 : 80);
    return { host: u.hostname.replace(/^\[|\]$/g, ''), port };
  } catch {
    return null;
  }
}

/* ---- Machine up, or off ---------------------------------------------------- */

/**
 * One TCP connect to the model server's port: `open` (something listens),
 * `refused` (the machine answered, nothing listens: it is up, its server is
 * not) or `silent` (no answer: the machine is off or out of reach).
 */
export type TcpProbe = (
  host: string,
  port: number,
  timeoutMs: number,
) => Promise<'open' | 'refused' | 'silent'>;

export const realTcpProbe: TcpProbe = (host, port, timeoutMs) =>
  new Promise((resolve) => {
    const socket = connect({ host, port });
    const done = (r: 'open' | 'refused' | 'silent') => {
      socket.destroy();
      resolve(r);
    };
    socket.setTimeout(timeoutMs, () => done('silent'));
    socket.once('connect', () => done('open'));
    socket.once('error', (err: NodeJS.ErrnoException) =>
      done(err.code === 'ECONNREFUSED' ? 'refused' : 'silent'),
    );
  });

/* ---- The stop command over SSH -------------------------------------------- */

export interface SshResult {
  /** The machine turned the key down (or the account). */
  refused: boolean;
  /** No answer on the SSH port. */
  unreachable: boolean;
  /** No ssh program on the Controller's machine. */
  missing: boolean;
  code: number | null;
  /** The command's own words (first line, short), never the key. */
  detail: string;
}

export type SshRunner = (to: WakeSsh, privateKey: string) => Promise<SshResult>;

const firstLine = (s: string) =>
  s
    .split(/\r?\n/)
    .map((l) => l.trim())
    .find(Boolean)
    ?.slice(0, 200) ?? '';

/** Read what ssh said into the three cases a person can act on. */
export function readSsh(code: number | null, stderr: string): SshResult {
  const refused =
    /permission denied|authentication failed|too many authentication failures|no supported authentication/i.test(
      stderr,
    );
  // Only a failure to connect. "Connection closed by remote host" after the
  // command ran is what a machine going to sleep looks like: not a failure.
  const unreachable =
    !refused &&
    code === 255 &&
    /connection refused|connection timed out|operation timed out|no route to host|could not resolve|network is unreachable/i.test(
      stderr,
    );
  return { refused, unreachable, missing: false, code, detail: firstLine(stderr) };
}

/**
 * The system's ssh, in batch mode (never prompts), with the key in a
 * private temp file for this one call. A machine seen for the first time is
 * trusted and remembered (accept-new); a changed host key is refused by ssh.
 */
export const realSsh: SshRunner = async (to, privateKey) => {
  const dir = await mkdtemp(join(tmpdir(), 'ancile-ssh-'));
  const keyFile = join(dir, 'id');
  try {
    await writeFile(keyFile, privateKey.endsWith('\n') ? privateKey : `${privateKey}\n`, { mode: 0o600 });
    return await new Promise<SshResult>((resolve) => {
      const child = spawn(
        'ssh',
        [
          '-i',
          keyFile,
          '-o',
          'BatchMode=yes',
          '-o',
          'IdentitiesOnly=yes',
          '-o',
          'StrictHostKeyChecking=accept-new',
          '-o',
          'ConnectTimeout=10',
          '-p',
          String(to.port),
          '-l',
          to.user,
          '--',
          to.host,
          to.command,
        ],
        { stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true },
      );
      let stderr = '';
      child.stderr?.on('data', (d: Buffer) => {
        if (stderr.length < 4_000) stderr += d.toString('utf8');
      });
      const timer = setTimeout(() => child.kill(), 30_000);
      child.once('error', () => {
        clearTimeout(timer);
        resolve({ refused: false, unreachable: false, missing: true, code: null, detail: '' });
      });
      child.once('close', (code) => {
        clearTimeout(timer);
        resolve(readSsh(code, stderr));
      });
    });
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
};

/** SSH keys by node id, in memory only (Core keeps them encrypted and gives them again). */
export class SshKeys {
  private readonly keys = new Map<string, string>();
  set(nodeId: string, key: string): void {
    this.keys.set(nodeId, key);
  }
  get(nodeId: string): string | undefined {
    return this.keys.get(nodeId);
  }
  has(nodeId: string): boolean {
    return this.keys.has(nodeId);
  }
  delete(nodeId: string): void {
    this.keys.delete(nodeId);
  }
}
