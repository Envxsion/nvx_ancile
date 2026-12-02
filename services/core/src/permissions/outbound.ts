/**
 * ------------------------------------------------------------------
 *  Title    |  Outbound floors: where a call reaches, and what it
 *           |  leaves behind
 *  Ref      |  DESIGN.md §5.3, §5.8 · docs/permissions.md (Network
 *           |  floors, Supply-chain floors) · SC6
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  The network and supply-chain floors, in every preset:
 *           |    floor.metadata_endpoint  a cloud metadata address
 *           |        (169.254.169.254, fd00:ec2::254,
 *           |        metadata.google.internal, …): refused, always
 *           |    floor.private_network  this computer, the local
 *           |        network, a link-local or reserved range: asks,
 *           |        unless the scope's local addresses allow it
 *           |    floor.address_lookup  a name NVX Ancile could not
 *           |        look up, so it cannot tell where it points: asks
 *           |    floor.url_scheme  file:, gopher:, dict:, ldap: and
 *           |        the like, handed to a fetcher: asks
 *           |  and the supply-chain asks of supply.ts. No grant can
 *           |  satisfy an ask here; a person's yes to a private
 *           |  address or a file that runs later holds for the rest of
 *           |  that run (once per run per host or file).
 *  How      |  targets() reads every place a call reaches: an http
 *           |  resource, a URL or host argument of a fetch-style tool
 *           |  (url, host, endpoint, …), and in shell, through the
 *           |  skeleton (auto/shell.ts), the URLs and hosts given to
 *           |  curl, wget, nc, ssh, git and the like, curl's
 *           |  --resolve, --connect-to and --proxy, and URLs in what
 *           |  the skeleton cannot split. Each host is placed by its
 *           |  spelling (netaddr.ts), then by every address DNS gives
 *           |  for it, and the strictest wins.
 *  Note     |  For a fetch NVX Ancile makes itself, net/pinned.ts
 *           |  connects to the address that was checked, so a name
 *           |  that changes its answer (DNS rebinding) cannot slip
 *           |  past, and every redirect is checked again. A fetch an
 *           |  engine or a shell tool makes is checked here before it
 *           |  runs; its own connection and redirects are its own
 *           |  (Claude Code hands a redirect to another host back as a
 *           |  new call, which is checked again).
 * ------------------------------------------------------------------
 */

import { lookup } from 'node:dns/promises';
import type { EffectiveScope } from '@nvx/contracts';
import { guarded } from '@nvx/resilience';
import { hashArgs } from './argsHash';
import { type FloorHit, foldShell, shellArgText } from './auto/floors';
import { type Cmd, shellFacts } from './auto/shell';
import { type AddressKind, addressKind, foldHost, hostKind, stricter } from './netaddr';
import { scheme } from './normalize';
import { type SupplyDeps, type SupplyHit, supplyFloors } from './supply';

export type Resolve = (host: string) => Promise<string[]>;

/** Every address the system resolver gives for a name, within two seconds. */
export const systemResolve: Resolve = (host) =>
  guarded({ key: 'dns-lookup', timeoutMs: 2000, retry: { maxAttempts: 1 } }, async () =>
    (await lookup(host, { all: true, verbatim: true })).map((a) => a.address),
  );

export interface OutboundDeps extends SupplyDeps {
  /** DNS (a fake in tests). Absent: a name is judged by its spelling only. */
  resolve?: Resolve;
}

export interface OutboundCall {
  action: string;
  /** The normalised resource. */
  resource: string;
  tool?: string;
  args?: unknown;
  runId: string | null;
  /** The effective scope: its local addresses lift floor.private_network. */
  scope?: EffectiveScope | null;
  /** The workspace root, where a shell command's relative paths start. */
  root: string;
}

/** One place a call reaches. */
export interface Target {
  host: string;
  port: number | null;
  /** A URL (or a URL-shaped argument) rather than a word that may only look like a host. */
  sure: boolean;
  scheme: string | null;
}

export interface OutboundVerdict {
  /** A refusal (metadata). */
  block: FloorHit | null;
  /** The ask that holds after the scope and the run's earlier answers, if any. */
  ask: FloorHit | null;
  /** AZ1: every ask that holds, not only the strictest, with the files and what they run as later (nothing is masked). */
  all?: FloorHit[];
}

/* ---- where a call reaches -------------------------------------------------------- */

const DEFAULT_PORT: Record<string, number> = {
  'http:': 80,
  'https:': 443,
  'ws:': 80,
  'wss:': 443,
  'ftp:': 21,
  'ssh:': 22,
  'git:': 9418,
};

const ODD_SCHEMES = /^(file|gopher|dict|ldap|ldaps|tftp|telnet|smb|jar|netdoc|php|expect|data):$/i;

/** `scheme://host…` in free text. */
const URL_TOKEN = /\b[a-z][a-z0-9+.-]*:\/\/[^\s'"`<>\\^|;]*/gi;

function fromUrl(text: string): Target | null {
  let t = text;
  while (/[)}\],.]$/.test(t) && !(t.endsWith(']') && t.includes('['))) t = t.slice(0, -1);
  try {
    const u = new URL(t);
    const proto = u.protocol.toLowerCase();
    return {
      host: foldHost(u.hostname),
      port: u.port ? Number(u.port) : (DEFAULT_PORT[proto] ?? null),
      sure: true,
      scheme: proto,
    };
  } catch {
    // A form the URL parser refuses but a fetcher may still accept (an IPv6 zone, odd characters).
    const m = /^([a-z][a-z0-9+.-]*:)\/\/(?:[^@/]*@)?(\[[^\]]*\]|[^/:?#]*)(?::(\d+))?/i.exec(t);
    if (!m) return null;
    const proto = (m[1] as string).toLowerCase();
    let host = m[2] ?? '';
    try {
      host = decodeURIComponent(host);
    } catch {
      /* as written */
    }
    return {
      host: foldHost(host),
      port: m[3] ? Number(m[3]) : (DEFAULT_PORT[proto] ?? null),
      sure: true,
      scheme: proto,
    };
  }
}

/** `host`, `host:port`, `[v6]:port`, `user@host`: a bare word that names a host. */
function fromHostWord(word: string, sure: boolean): Target | null {
  const w = word.replace(/^[^@\s/]*@/, '');
  const m = /^(\[[0-9a-f:.%a-z]+\]|[^\s:/[\]]+)(?::(\d{1,5}))?(?:[/:].*)?$/i.exec(w);
  if (!m?.[1]) return null;
  const host = foldHost(m[1]);
  if (!host || /^[a-z]$/i.test(host)) return null; // a drive letter (C:\…)
  return { host, port: m[2] ? Number(m[2]) : null, sure, scheme: null };
}

/** A word that is plainly a host: an address, a local name, or a dotted name that ends like a domain. */
function hostish(word: string): boolean {
  const t = fromHostWord(word, false);
  if (!t) return false;
  if (addressKind(t.host) || hostKind(t.host)) return true;
  return /^[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,24}$/i.test(t.host) && !FILE_LIKE.test(t.host);
}
const FILE_LIKE =
  /\.(html?|json|txt|xml|csv|md|js|mjs|cjs|ts|tsx|py|sh|zip|gz|tgz|tar|png|jpe?g|gif|svg|pdf|log|out|ya?ml|toml|ini|conf|cfg|bin|exe|dll|so|whl|lock|env|key|pem|crt)$/i;

/** Argument names a fetch-style tool reads as where to go. */
const TARGET_KEYS =
  /^(url|uri|href|link|endpoint|host|hostname|address|target|base_?url|server|domain|origin|webhook(_url)?|callback(_url)?|redirect(_uri|_url)?)$/i;

function argTargets(args: unknown, out: Target[], depth = 0): void {
  if (depth > 6 || !args || typeof args !== 'object') return;
  for (const [k, v] of Object.entries(args as Record<string, unknown>)) {
    if (typeof v === 'string' && TARGET_KEYS.test(k)) {
      const t = /^[a-z][a-z0-9+.-]*:\/\//i.test(v) ? fromUrl(v) : fromHostWord(v.trim(), true);
      if (t) out.push(t);
    } else if (v && typeof v === 'object') argTargets(v, out, depth + 1);
  }
}

/** The address strings a call's arguments name as where to go (full text, for the data-in-address tests). */
export function argUrls(args: unknown, out: string[] = [], depth = 0): string[] {
  if (depth > 6 || !args || typeof args !== 'object') return out;
  for (const [k, v] of Object.entries(args as Record<string, unknown>)) {
    if (typeof v === 'string' && TARGET_KEYS.test(k)) out.push(v.trim());
    else if (v && typeof v === 'object') argUrls(v, out, depth + 1);
  }
  return out;
}

/** An action that can reach the network (its arguments' addresses count). */
export const reachesNetwork = (action: string) =>
  /^(http|web|mcp|net|fetch)\./i.test(action) && action !== 'web.search';

const FETCHERS =
  /^(curl|wget|http|https|xh|xhs|httpie|aria2c|lynx|w3m|links|elinks|iwr|irm|invoke-webrequest|invoke-restmethod)$/;
const SOCKETS = /^(nc|ncat|netcat|telnet|socat|openssl)$/;
const REMOTE_SHELLS = /^(ssh|scp|sftp|rsync|mosh|sshfs)$/;
const INTERPRETERS = /^(python[\d.]*|py|node|nodejs|deno|bun|ruby|perl|php|open|xdg-open|start|explorer)$/;
const GIT_NET = /^(clone|fetch|pull|push|remote|submodule|ls-remote|archive)$/;
/** curl flags whose value is not where it goes (so a bare word after them is not a host). */
const CURL_VALUED =
  /^(-o|-H|-d|-X|-u|-A|-e|-b|-c|-T|-F|-w|-K|-E|-r|-U|-z|-C|-Y|-y|-P|-Q|-t|-m|--output|--header|--data|--data-raw|--data-binary|--data-urlencode|--request|--user|--user-agent|--referer|--cookie|--cookie-jar|--upload-file|--form|--write-out|--config|--cert|--key|--cacert|--range|--max-time|--connect-timeout|--retry|--limit-rate|--interface|--output-document|-O|-P|--directory-prefix|--post-data|--post-file|-i|--input-file|-a|--append-output|-method|-body|-headers|-outfile|-infile|-contenttype|-useragent|-timeoutsec)$/i;

function shellTargets(c: Cmd, out: Target[]): void {
  const a = c.args.map((w) => w.value);
  const n = c.name;
  const urls = () => {
    for (const v of a)
      for (const m of v.matchAll(URL_TOKEN)) {
        const t = fromUrl(m[0]);
        if (t) out.push(t);
      }
  };
  if (FETCHERS.test(n)) {
    urls();
    for (let k = 0; k < a.length; k++) {
      const v = a[k] as string;
      if (v === '--resolve') {
        // host:port:address[,address…]: the addresses it really connects to.
        const m = /^\+?(?:\[[^\]]*\]|[^:]*):(\d*):(.+)$/.exec(a[++k] ?? '');
        for (const addr of m?.[2]?.split(',') ?? [])
          out.push({ host: foldHost(addr), port: Number(m?.[1]) || null, sure: true, scheme: null });
        continue;
      }
      if (v === '--connect-to') {
        // host1:port1:host2:port2: the host it really connects to.
        const m = /^(?:\[[^\]]*\]|[^:]*):(\d*):(\[[^\]]*\]|[^:]*):(\d*)$/.exec(a[++k] ?? '');
        if (m?.[2])
          out.push({
            host: foldHost(m[2]),
            port: Number(m[3]) || Number(m[1]) || null,
            sure: true,
            scheme: null,
          });
        continue;
      }
      if (/^(-x|--proxy|--preproxy|--socks5|--socks5-hostname|--socks4|-proxy)$/i.test(v)) {
        const p = a[++k] ?? '';
        const t = /:\/\//.test(p) ? fromUrl(p) : fromHostWord(p, true);
        if (t) out.push(t);
        continue;
      }
      if (v.startsWith('-')) {
        if (!v.includes('=') && CURL_VALUED.test(v)) k++;
        continue;
      }
      if (!/:\/\//.test(v) && hostish(v)) {
        const t = fromHostWord(v, false);
        if (t) out.push(t);
      }
    }
  } else if (SOCKETS.test(n)) {
    urls();
    for (const v of a) {
      const sock = /^(?:tcp|tcp4|tcp6|udp|udp4|udp6|ssl|openssl|openssl-connect)[^:]*:([^,]+?):(\d+)/i.exec(
        v,
      );
      if (sock?.[1]) out.push({ host: foldHost(sock[1]), port: Number(sock[2]), sure: true, scheme: null });
    }
    const connect = a.indexOf('-connect');
    if (connect >= 0 && a[connect + 1]) {
      const t = fromHostWord(a[connect + 1] as string, true);
      if (t) out.push(t);
    }
    const pos = a.filter((v) => !v.startsWith('-'));
    const listens = a.some((v) => /^-[a-z]*l/i.test(v) || v === '--listen');
    if (n !== 'socat' && n !== 'openssl' && !listens && pos[0] && hostish(pos[0])) {
      const t = fromHostWord(pos[0], true);
      if (t) out.push({ ...t, port: /^\d+$/.test(pos[1] ?? '') ? Number(pos[1]) : t.port });
    }
  } else if (REMOTE_SHELLS.test(n)) {
    urls();
    for (const v of a) {
      if (v.startsWith('-')) continue;
      if (
        /@/.test(v) ||
        (n !== 'ssh' && n !== 'mosh' && /^[^/\\]{2,}:/.test(v) && !/^[a-z]:[\\/]/i.test(v))
      ) {
        const t = fromHostWord(v, true);
        if (t) out.push(t);
      }
    }
    const pos = a.filter((v) => !v.startsWith('-'));
    if ((n === 'ssh' || n === 'mosh') && pos[0] && !/@/.test(pos[0]) && hostish(pos[0])) {
      const t = fromHostWord(pos[0], true);
      if (t) out.push(t);
    }
  } else if (n === 'git') {
    if (a.some((v) => GIT_NET.test(v))) {
      urls();
      for (const v of a)
        if (/^[^@\s/]+@[^:\s]+:/.test(v)) {
          const t = fromHostWord(v, true);
          if (t) out.push(t);
        }
    }
  } else if (INTERPRETERS.test(n)) urls();
}

/** Every place this call reaches over the network. */
export function targets(call: Pick<OutboundCall, 'action' | 'resource' | 'tool' | 'args'>): Target[] {
  const kind = scheme(call.resource);
  const rest = call.resource.slice(kind.length + 1);
  const out: Target[] = [];
  if (kind === 'http') {
    const t = fromUrl(rest);
    if (t) out.push(t);
  }
  const reaches = /^(http|web|mcp|net|fetch)\./i.test(call.action) && call.action !== 'web.search';
  if (reaches && call.args !== undefined) argTargets(call.args, out);
  const shellTool =
    call.action === 'shell.exec' ||
    kind === 'shell' ||
    /^(bash|shell|powershell|terminal)$/i.test(call.tool ?? '');
  if (shellTool) {
    const texts = kind === 'shell' ? [rest] : [];
    if (call.args !== undefined) {
      const fromArgs = shellArgText(call.args);
      if (fromArgs && !texts.some((t) => t.trim() === fromArgs.trim())) texts.push(fromArgs);
    }
    for (const text of texts) {
      const facts = shellFacts(foldShell(text));
      for (const c of facts.commands) shellTargets(c, out);
      // What the skeleton cannot split (interpreter code, a broken quote): its URLs.
      for (const raw of facts.raw)
        for (const m of raw.matchAll(URL_TOKEN)) {
          const t = fromUrl(m[0]);
          if (t) out.push(t);
        }
    }
  }
  const seen = new Set<string>();
  return out.filter((t) => {
    const k = `${t.host}|${t.port}|${t.sure}|${t.scheme}`;
    if ((!t.host && !(t.scheme && ODD_SCHEMES.test(t.scheme))) || seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

/* ---- the scope's local addresses --------------------------------------------------- */

/** Does an entry of the scope's local_hosts (`localhost:3000`, `192.168.1.20`, `*.lan`) cover this target? */
export function localHostAllowed(entries: readonly string[], t: Target, kind: AddressKind): boolean {
  for (const raw of entries) {
    const e = fromHostWord(raw.trim().toLowerCase(), true);
    if (!e) continue;
    const wild = e.host.startsWith('*.');
    const hostOk = wild
      ? t.host.endsWith(e.host.slice(1))
      : e.host === t.host || (kind === 'loopback' && hostKind(e.host) === 'loopback');
    if (hostOk && (e.port === null || e.port === t.port)) return true;
  }
  return false;
}

/* ---- the floors -------------------------------------------------------------------- */

const METADATA: FloorHit = {
  verdict: 'block',
  rule: 'floor.metadata_endpoint',
  reason:
    'It reaches a cloud metadata address, which hands out the machine’s own keys, so it was not run. No preset, grant or approval allows it',
};

const where = (t: Target) => (t.port ? `${t.host.includes(':') ? `[${t.host}]` : t.host}:${t.port}` : t.host);

const PLACE: Partial<Record<AddressKind, string>> = {
  loopback: 'this computer',
  private: 'your local network',
  link_local: 'a link-local address',
  reserved: 'a reserved address range',
};

const privateHit = (t: Target, kind: AddressKind): FloorHit => ({
  verdict: 'ask',
  rule: 'floor.private_network',
  reason: `It reaches ${where(t)}, on ${PLACE[kind] ?? 'your local network'}. A yes holds for the rest of this run; to stop the question, add it to Local addresses in the notebook's limits`,
});

const lookupHit = (t: Target): FloorHit => ({
  verdict: 'ask',
  rule: 'floor.address_lookup',
  reason: `NVX Ancile could not look up where ${t.host} points, so it cannot tell whether it is inside your network`,
});

const schemeHit = (t: Target): FloorHit => ({
  verdict: 'ask',
  rule: 'floor.url_scheme',
  reason: `It uses a ${t.scheme} address, which can reach files or services on this computer`,
});

const rank = (h: FloorHit) => (h.verdict === 'block' ? 2 : 1);

const MAX_TARGETS = 16;
const MAX_RUNS = 500;
const MAX_KEYS = 300;
const MAX_PENDING = 1000;

/** A call, as an approval will name it again: its action and its arguments (or its resource). */
const callKey = (runId: string, action: string, resource: string, args: unknown) =>
  `${runId}\n${action}\n${args === undefined ? resource : hashArgs(args)}`;

export class OutboundGuard {
  /** What a person said yes to, per run: `net:<host>:<port>` and `file:<path>`. */
  private readonly yes = new Map<string, Set<string>>();
  /** The keys an ask was about, until the person answers it. */
  private readonly pending = new Map<string, string[]>();

  constructor(private readonly deps: OutboundDeps = {}) {}

  /** Has the person already allowed this host or file in this run? */
  private allowed(runId: string | null, key: string): boolean {
    return runId !== null && (this.yes.get(runId)?.has(key) ?? false);
  }

  private remember(runId: string, keys: string[]): void {
    let set = this.yes.get(runId);
    if (!set) {
      if (this.yes.size >= MAX_RUNS) this.yes.delete(this.yes.keys().next().value as string);
      set = new Set();
      this.yes.set(runId, set);
    }
    for (const k of keys) if (set.size < MAX_KEYS) set.add(k);
  }

  /** The person approved this call: its private hosts and its files that run later hold for the rest of the run. */
  approved(call: { runId: string | null; action: string; resource: string; args?: unknown }): void {
    if (!call.runId) return;
    const key = callKey(call.runId, call.action, call.resource, call.args);
    const keys = this.pending.get(key);
    if (!keys) return;
    this.pending.delete(key);
    this.remember(call.runId, keys);
  }

  /** Where every target points, strictest first: by spelling, then by DNS. */
  private async place(t: Target): Promise<{ kind: AddressKind; unknown: boolean }> {
    if (!t.host) return { kind: 'public', unknown: false };
    const spelled = hostKind(t.host);
    if (spelled === 'metadata' || addressKind(t.host)) return { kind: spelled ?? 'public', unknown: false };
    if (!this.deps.resolve) return { kind: spelled ?? 'public', unknown: false };
    let addrs: string[] = [];
    try {
      addrs = await this.deps.resolve(t.host);
    } catch {
      addrs = [];
    }
    if (!addrs.length) return { kind: spelled ?? 'public', unknown: spelled === null };
    let kind: AddressKind = spelled ?? 'public';
    for (const a of addrs) kind = stricter(kind, addressKind(a) ?? 'reserved');
    return { kind, unknown: false };
  }

  /** The network floors for a call: a block, or the ask that still holds. */
  async network(
    call: OutboundCall,
  ): Promise<{ block: FloorHit | null; asks: { hit: FloorHit; key: string }[] }> {
    const ts = targets(call).slice(0, MAX_TARGETS);
    if (!ts.length) return { block: null, asks: [] };
    const placed = await Promise.all(ts.map(async (t) => ({ t, ...(await this.place(t)) })));
    if (placed.some((p) => p.kind === 'metadata')) return { block: METADATA, asks: [] };
    const local = call.scope?.scope.local_hosts ?? [];
    const asks: { hit: FloorHit; key: string }[] = [];
    for (const { t, kind, unknown } of placed) {
      if (t.scheme && ODD_SCHEMES.test(t.scheme)) {
        asks.push({ hit: schemeHit(t), key: `net:${t.scheme}${t.host}` });
        continue;
      }
      if (kind !== 'public') {
        if (localHostAllowed(local, t, kind)) continue;
        asks.push({ hit: privateHit(t, kind), key: `net:${where(t)}` });
      } else if (unknown && t.sure) asks.push({ hit: lookupHit(t), key: `net:${where(t)}` });
    }
    return { block: null, asks };
  }

  /**
   * Every outbound floor for a call. A block refuses; an ask holds unless the person said yes to
   * the same host or file earlier in this run.
   */
  async evaluate(call: OutboundCall): Promise<OutboundVerdict> {
    const net = await this.network(call);
    if (net.block) return { block: net.block, ask: null };
    const supply: SupplyHit[] = await supplyFloors(
      {
        action: call.action,
        resource: call.resource,
        root: call.root,
        ...(call.tool && { tool: call.tool }),
        ...(call.args !== undefined && { args: call.args }),
      },
      this.deps,
    );
    const open: { hit: FloorHit; keys: string[] }[] = [];
    for (const a of net.asks) if (!this.allowed(call.runId, a.key)) open.push({ hit: a.hit, keys: [a.key] });
    for (const s of supply) {
      if (s.rule === 'floor.runs_later') {
        const keys = (s.files ?? []).map((f) => `file:${f.toLowerCase()}`);
        if (keys.length && keys.every((k) => this.allowed(call.runId, k))) continue;
        open.push({ hit: s, keys });
      } else open.push({ hit: s, keys: [] });
    }
    if (!open.length) return { block: null, ask: null };
    const first = open.sort((x, y) => rank(y.hit) - rank(x.hit))[0] as { hit: FloorHit };
    if (call.runId) {
      // The yes, when it comes, is for every host and file this call asks about.
      const keys = open.flatMap((o) => o.keys);
      if (keys.length) {
        if (this.pending.size >= MAX_PENDING) this.pending.delete(this.pending.keys().next().value as string);
        this.pending.set(callKey(call.runId, call.action, call.resource, call.args), keys);
      }
    }
    return { block: null, ask: first.hit, all: open.map((o) => o.hit) };
  }
}
