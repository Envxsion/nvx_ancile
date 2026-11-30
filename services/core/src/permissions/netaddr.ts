/**
 * ------------------------------------------------------------------
 *  Title    |  Network addresses: where a host really points
 *  Ref      |  DESIGN.md §5.8 · docs/permissions.md (Network floors) ·
 *           |  SC6
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Says what kind of place an address or a host name is:
 *           |  a cloud metadata service (never reached), this computer,
 *           |  the local network, a link-local or reserved range (a
 *           |  person decides), or the public internet.
 *  How      |  Pure. Every spelling is folded to bytes first: IPv4 in
 *           |  decimal, octal or hex, with one to four parts (the way
 *           |  inet_aton and the URL parser read it), IPv6 with `::`,
 *           |  a zone or a dotted tail, and the IPv6 forms that carry an
 *           |  IPv4 address inside (mapped, compatible, NAT64, 6to4,
 *           |  Teredo). A name is judged by its spelling (localhost,
 *           |  .local, a metadata name, an address written into a
 *           |  wildcard-DNS name such as 10.0.0.1.nip.io); what it
 *           |  resolves to is judged by the caller, after DNS.
 *  Note     |  The metadata list is from the cloud providers' public
 *           |  documentation, with vigil's SSRF list (Apache-2.0) as a
 *           |  cross-check; written fresh (NOTICE.md).
 * ------------------------------------------------------------------
 */

export type AddressKind = 'metadata' | 'loopback' | 'private' | 'link_local' | 'reserved' | 'public';

/** IPv4 addresses that serve a cloud machine's own credentials and settings. */
const METADATA_V4 = new Set([
  '169.254.169.254', // AWS, Azure, Google Cloud, Oracle, DigitalOcean, OpenStack, and most others
  '169.254.170.2', // AWS ECS task credentials
  '169.254.170.23', // AWS EKS Pod Identity
  '169.254.0.23', // Tencent Cloud
  '100.100.100.200', // Alibaba Cloud
  '192.0.0.192', // Oracle Cloud (older address)
  '168.63.129.16', // Azure WireServer
]);

/** IPv6 addresses of the same services. */
const METADATA_V6 = ['fd00:ec2::254', 'fd00:ec2::23', 'fd20:ce::254'];

/** Names of the same services. */
const METADATA_NAMES = new Set([
  'metadata.google.internal',
  'metadata.goog',
  'metadata',
  'instance-data',
  'instance-data.ec2.internal',
  'metadata.tencentyun.com',
]);

/** Names that mean this computer. */
const LOOPBACK_NAMES = new Set([
  'localhost',
  'localhost.localdomain',
  'ip6-localhost',
  'ip6-loopback',
  'host.docker.internal',
  'gateway.docker.internal',
  'host.containers.internal',
  'kubernetes.docker.internal',
  'localtest.me',
  'lvh.me',
]);

/** Name endings that only resolve inside a network. */
const LOCAL_SUFFIX =
  /\.(localhost|local|lan|home|home\.arpa|internal|intranet|corp|localdomain|localtest\.me|lvh\.me)$/;

/** Public wildcard DNS that answers with the address written into the name. */
const WILDCARD_DNS = /\.(nip\.io|sslip\.io|xip\.io|traefik\.me|localtest\.direct)$/;

const RANK: Record<AddressKind, number> = {
  public: 0,
  reserved: 1,
  link_local: 2,
  private: 3,
  loopback: 4,
  metadata: 5,
};

/** The stricter of two kinds: metadata over this computer over the local network over the internet. */
export const stricter = (a: AddressKind, b: AddressKind): AddressKind => (RANK[b] > RANK[a] ? b : a);

/* ---- spellings --------------------------------------------------------------- */

function part(text: string): number | null {
  if (!text) return null;
  let digits = text;
  let base = 10;
  if (/^0x/i.test(text)) {
    digits = text.slice(2);
    base = 16;
    if (!/^[0-9a-f]*$/i.test(digits)) return null;
    if (digits === '') return 0;
  } else if (text.length > 1 && text.startsWith('0')) {
    digits = text.slice(1);
    base = 8;
    if (!/^[0-7]+$/.test(digits)) return null;
  } else if (!/^\d+$/.test(text)) return null;
  digits = digits.replace(/^0+(?=.)/, '');
  if (digits.length > 12) return null;
  const n = Number.parseInt(digits, base);
  return Number.isFinite(n) ? n : null;
}

/**
 * IPv4 in any spelling a resolver accepts: `127.0.0.1`, `2130706433`, `0x7f.1`, `0177.0.0.01`,
 * `127.1`. Four bytes, or null when it is not one.
 */
export function parseIPv4(text: string): number[] | null {
  const t = text.endsWith('.') ? text.slice(0, -1) : text;
  if (!t || t.length > 64 || !/^[0-9a-fx.]+$/i.test(t)) return null;
  const parts = t.split('.');
  if (parts.length > 4) return null;
  const nums: number[] = [];
  for (const p of parts) {
    const n = part(p);
    if (n === null) return null;
    nums.push(n);
  }
  const last = nums.pop() as number;
  if (nums.some((n) => n > 255)) return null;
  const room = 4 - nums.length;
  if (last >= 2 ** (8 * room)) return null;
  const tail: number[] = [];
  for (let k = room - 1; k >= 0; k--) tail.push(Math.floor(last / 2 ** (8 * k)) % 256);
  return [...nums, ...tail];
}

/** IPv6 as 16 bytes: `::1`, `[::ffff:127.0.0.1]`, `fe80::1%eth0`. Null when it is not one. */
export function parseIPv6(text: string): number[] | null {
  let t = text.trim();
  if (t.startsWith('[') && t.endsWith(']')) t = t.slice(1, -1);
  const zone = t.indexOf('%');
  if (zone >= 0) t = t.slice(0, zone);
  if (!t.includes(':') || t.length > 64 || !/^[0-9a-f:.]+$/i.test(t)) return null;
  let tail: number[] = [];
  const lastColon = t.lastIndexOf(':');
  const after = t.slice(lastColon + 1);
  if (after.includes('.')) {
    if (!/^\d{1,3}(\.\d{1,3}){3}$/.test(after)) return null;
    tail = after.split('.').map(Number);
    if (tail.some((n) => n > 255)) return null;
    t = `${t.slice(0, lastColon + 1)}0:0`;
  }
  const halves = t.split('::');
  if (halves.length > 2) return null;
  const groups = (s: string) => (s === '' ? [] : s.split(':'));
  const head = groups(halves[0] as string);
  const back = halves.length === 2 ? groups(halves[1] as string) : [];
  const fill = 8 - head.length - back.length;
  if (halves.length === 1 ? fill !== 0 : fill < 1) return null;
  const all = [...head, ...Array(halves.length === 2 ? fill : 0).fill('0'), ...back];
  const bytes: number[] = [];
  for (const g of all) {
    if (!/^[0-9a-f]{1,4}$/i.test(g)) return null;
    const n = Number.parseInt(g, 16);
    bytes.push(n >> 8, n & 255);
  }
  if (tail.length) bytes.splice(12, 4, ...tail);
  return bytes.length === 16 ? bytes : null;
}

const v4Text = (b: number[]) => b.join('.');

/* ---- kinds ------------------------------------------------------------------- */

function kindV4(b: number[]): AddressKind {
  const [a = 0, c = 0] = b;
  if (METADATA_V4.has(v4Text(b))) return 'metadata';
  if (a === 0 || a === 127) return 'loopback'; // 0.0.0.0 reaches this computer's own services
  if (a === 10 || (a === 172 && c >= 16 && c <= 31) || (a === 192 && c === 168)) return 'private';
  if (a === 100 && c >= 64 && c <= 127) return 'private'; // shared address space (carrier NAT, Tailscale)
  if (a === 169 && c === 254) return 'link_local';
  if (a === 192 && c === 0 && b[2] === 0) return 'reserved';
  if (a >= 224) return 'reserved'; // multicast, reserved, broadcast
  return 'public';
}

function kindV6(b: number[]): AddressKind {
  for (const m of METADATA_V6) {
    const mb = parseIPv6(m) as number[];
    if (mb.every((x, k) => x === b[k])) return 'metadata';
  }
  const zero = (from: number, to: number) => b.slice(from, to).every((x) => x === 0);
  const v4 = (at: number) => kindV4(b.slice(at, at + 4));
  if (zero(0, 16)) return 'loopback'; // ::
  if (zero(0, 15) && b[15] === 1) return 'loopback'; // ::1
  if (zero(0, 10) && b[10] === 255 && b[11] === 255) return v4(12); // ::ffff:a.b.c.d
  if (zero(0, 12)) return v4(12); // ::a.b.c.d (IPv4-compatible)
  if (b[0] === 0 && b[1] === 0x64 && b[2] === 0xff && b[3] === 0x9b) return v4(12); // NAT64
  if (b[0] === 0x20 && b[1] === 0x02) return v4(2); // 6to4
  if (b[0] === 0x20 && b[1] === 0x01 && b[2] === 0 && b[3] === 0) {
    // Teredo: the server's address, and the client's with every bit flipped.
    const client = b.slice(12, 16).map((x) => 255 - x);
    return stricter(v4(4), kindV4(client));
  }
  if (b[0] === 0xfe && ((b[1] as number) & 0xc0) === 0x80) return 'link_local'; // fe80::/10
  if (b[0] === 0xfe && ((b[1] as number) & 0xc0) === 0xc0) return 'private'; // fec0::/10 (site-local)
  if (((b[0] as number) & 0xfe) === 0xfc) return 'private'; // fc00::/7 (unique local)
  if (b[0] === 0xff) return 'reserved'; // multicast
  if (b[0] === 1 && b[1] === 0 && zero(2, 8)) return 'reserved'; // 100::/64, discard
  return 'public';
}

/** An address literal in any spelling, as bytes with its family; null for a name. */
export function parseAddress(text: string): { v: 4 | 6; bytes: number[] } | null {
  const v4 = parseIPv4(text);
  if (v4) return { v: 4, bytes: v4 };
  const v6 = parseIPv6(text);
  return v6 ? { v: 6, bytes: v6 } : null;
}

/** What kind of place an address literal is; null when the text is not an address. */
export function addressKind(text: string): AddressKind | null {
  const a = parseAddress(text);
  if (!a) return null;
  return a.v === 4 ? kindV4(a.bytes) : kindV6(a.bytes);
}

/** A host name or address, folded: lower case, no brackets, no trailing dot. */
export function foldHost(host: string): string {
  let h = host.trim().toLowerCase();
  if (h.startsWith('[') && h.endsWith(']')) h = h.slice(1, -1);
  return h.replace(/\.+$/, '');
}

/**
 * What a host is by its spelling alone, before any lookup: an address literal's kind, a metadata
 * name, a name for this computer or the local network, an address written into a wildcard-DNS
 * name. `null` means a name only DNS can place.
 */
export function hostKind(host: string): AddressKind | null {
  const h = foldHost(host);
  if (!h) return null;
  const literal = addressKind(h);
  if (literal) return literal;
  if (METADATA_NAMES.has(h)) return 'metadata';
  if (LOOPBACK_NAMES.has(h) || h.endsWith('.localhost')) return 'loopback';
  if (WILDCARD_DNS.test(h)) {
    // 10.0.0.1.nip.io, app-10-0-0-1.sslip.io, 0a000001.nip.io
    const stem = h.replace(WILDCARD_DNS, '');
    const dotted = /(?:^|[.-])(\d{1,3}(?:[.-]\d{1,3}){3})$/.exec(stem);
    const hex = /(?:^|[.-])([0-9a-f]{8})$/.exec(stem);
    const embedded = dotted ? dotted[1]?.replace(/-/g, '.') : hex ? `0x${hex[1]}` : null;
    const kind = embedded ? addressKind(embedded) : null;
    if (kind) return kind;
  }
  if (h.endsWith('.localtest.me') || h.endsWith('.lvh.me')) return 'loopback';
  if (LOCAL_SUFFIX.test(h) || !h.includes('.')) return 'private';
  return null;
}
