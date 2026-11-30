/**
 * ------------------------------------------------------------------
 *  Title    |  What leaves this computer
 *  Ref      |  ST1 §5.7 (spec ST1) · docs/privacy.md
 *  ID       |  contracts
 * ------------------------------------------------------------------
 *  Purpose  |  Every standing route that sends data off this machine,
 *           |  in one list, and a pure function that says which of
 *           |  them are live from what the Cockpit already knows. The
 *           |  Settings panel draws the answer and links each route to
 *           |  its control; nothing here reads, writes or calls.
 *  How      |  LEAVE_ROUTES is the list: what each route is, the
 *           |  registry row that controls it, what goes out, and what a
 *           |  private notebook does about it (docs/privacy.md). A fact
 *           |  is `undefined` until it has been read, `[]`, `false` or
 *           |  `null` once it has been read and the route is off.
 *           |  liveRoutes(facts) returns the routes that are on now, in
 *           |  the order they matter, each with its state in words. With
 *           |  `privateOpen` it marks the routes a private notebook
 *           |  stops. quietWords(facts) says why nothing is live, for
 *           |  the routes that were read.
 *  Note     |  Live means connected and switched on, so the next time
 *           |  its feature runs the data goes. A key with no model, or
 *           |  a remote set with the backup off, is possible and is not
 *           |  listed. Per-call web tools are not a route: each call
 *           |  goes through the permission gate on its real arguments.
 *           |  A private notebook stops a tool server away from this
 *           |  computer unless the person allowed that server for that
 *           |  notebook (privateMcpAllowed), and keeps its own memory
 *           |  file out of the memory backup (PF1).
 * ------------------------------------------------------------------
 */

import type { SwitchableCapability } from './privacy';

export const LEAVE_ROUTE_IDS = [
  'cloud_models',
  'claude_code',
  'rented_nodes',
  'helper_models',
  'meaning_search',
  'web_factcheck',
  'mcp_remote',
  'sync',
  'memory_backup',
  'claude_telemetry',
  'usage_stats',
  'price_watch',
  'free_check',
  'update_check',
] as const;
export type LeaveRouteId = (typeof LEAVE_ROUTE_IDS)[number];

export interface LeaveRoute {
  id: LeaveRouteId;
  /** The name in the list. */
  label: string;
  /** One sentence on what the route is. */
  line: string;
  /** The registry row that controls it (settings-registry.ts). */
  row: string;
  /** What goes out, as the end of "Sends …". */
  sends: string;
  /** True when the route is known to send nothing from a notebook, so the list can say so. */
  nothingFromNotebooks: boolean;
  /** A private notebook stops this route (docs/privacy.md). */
  privateOff: boolean;
  /** Why, in one sentence. */
  privateReason: string;
  /** For a route a private notebook does not stop and could be expected to: why it carries on. */
  privateStays?: string;
  /** The Settings → Private notebooks switch that lifts the stop, when the person has one. */
  capability?: SwitchableCapability;
  /** In the "nothing leaves" sentence: how the route is named when it is not live. */
  quiet: { group: 'connected' | 'off'; name: string; plural?: boolean };
}

export const LEAVE_ROUTES: readonly LeaveRoute[] = [
  {
    id: 'cloud_models',
    label: 'Cloud models',
    line: 'Each message goes to the provider of the model that answers it.',
    row: 'models.modelsList',
    sends: 'your messages and the text a reply draws on',
    nothingFromNotebooks: false,
    privateOff: true,
    privateReason: 'A private notebook answers with models on this computer only.',
    quiet: { group: 'connected', name: 'cloud model' },
  },
  {
    id: 'claude_code',
    label: 'Claude Code',
    line: 'A thread that uses Claude Code sends its work to Anthropic through the Claude Code on this computer.',
    row: 'models.claudeAccount',
    sends: 'your messages and the files it reads, to Anthropic',
    nothingFromNotebooks: false,
    privateOff: true,
    privateReason: 'Claude Code is never used in a private notebook.',
    quiet: { group: 'connected', name: 'Claude Code' },
  },
  {
    id: 'rented_nodes',
    label: 'Rented machine',
    line: 'A model on a machine you rent from a provider answers there.',
    row: 'models.nodes',
    sends: 'your messages and the text a reply draws on, to a machine you rent',
    nothingFromNotebooks: false,
    privateOff: true,
    privateReason: 'A rented machine is someone else’s computer, so a private notebook leaves it out.',
    quiet: { group: 'connected', name: 'rented machine' },
  },
  {
    id: 'helper_models',
    label: 'Hosted helper models',
    line: 'Small models pick routes and judge checks for Auto mode, flows and fact-checks.',
    row: 'models.helperRoutes',
    sends: 'a short summary of the turn',
    nothingFromNotebooks: false,
    privateOff: true,
    privateReason:
      'A private notebook uses a helper on this computer, or the rules, unless you allow hosted ones.',
    capability: 'decisions_off_machine',
    quiet: { group: 'connected', name: 'hosted helper model' },
  },
  {
    id: 'meaning_search',
    label: 'Meaning search on a provider',
    line: 'Passages of your sources are turned into numbers for search by a provider or a node.',
    row: 'knowledge.embedding',
    sends: 'passages of your sources',
    nothingFromNotebooks: false,
    privateOff: true,
    privateReason: 'A private notebook always searches by meaning with the model on this computer.',
    quiet: { group: 'connected', name: 'provider for meaning search' },
  },
  {
    id: 'web_factcheck',
    label: 'Web look-ups for fact-checks',
    line: 'A claim your sources do not cover is looked up on the web. A notebook can switch it off in its Sources panel.',
    row: 'privacy.privateWeb',
    sends: 'the words of a claim your sources do not cover',
    nothingFromNotebooks: false,
    privateOff: true,
    privateReason: 'A private notebook checks facts against its own sources unless you allow the web.',
    capability: 'factcheck_web',
    quiet: { group: 'connected', name: 'web search for fact-checks' },
  },
  {
    id: 'mcp_remote',
    label: 'Tool servers at a web address',
    line: 'A tool server away from this computer gets the details of each call the assistant makes to it.',
    row: 'extensions.mcpServers',
    sends: 'the details of each tool call',
    nothingFromNotebooks: false,
    privateOff: true,
    privateReason:
      'A private notebook does not use a tool server away from this computer, unless you allow that server for the notebook.',
    quiet: { group: 'connected', name: 'remote tool server' },
  },
  {
    id: 'sync',
    label: 'Sync between your computers',
    line: 'Your workspace is encrypted on this computer and goes to the sync relay for your other computers.',
    row: 'computer.sync',
    sends: 'your notebooks, threads, notes and settings, encrypted',
    nothingFromNotebooks: false,
    privateOff: true,
    privateReason: 'A private notebook stays out of sync.',
    quiet: { group: 'off', name: 'sync' },
  },
  {
    id: 'memory_backup',
    label: 'Memory backup',
    line: 'Memory is pushed to the git remote you set.',
    row: 'knowledge.backup',
    sends: 'your memory files',
    nothingFromNotebooks: false,
    privateOff: true,
    privateReason: 'What a private notebook teaches memory is kept out of the backup.',
    quiet: { group: 'off', name: 'memory backup' },
  },
  {
    id: 'claude_telemetry',
    label: 'Claude Code’s own usage data',
    line: 'Claude Code’s own reporting to Anthropic, not NVX Ancile’s.',
    row: 'privacy.claudeTelemetry',
    sends: 'Claude Code’s own usage data, to Anthropic',
    nothingFromNotebooks: false,
    privateOff: true,
    privateReason: 'Claude Code is never used in a private notebook.',
    quiet: { group: 'off', name: 'Claude Code’s own usage reporting' },
  },
  {
    id: 'usage_stats',
    label: 'Anonymous usage stats',
    line: 'Counts and timings about how the app is used, in ranges, never content.',
    row: 'privacy.usageStats',
    sends: 'counts and timings about how you use the app',
    nothingFromNotebooks: true,
    privateOff: false,
    privateReason: 'A private notebook does not change what usage stats count.',
    quiet: { group: 'off', name: 'usage stats', plural: true },
  },
  {
    id: 'price_watch',
    label: 'Price list check',
    line: 'Prices are compared with OpenRouter’s public list now and then.',
    row: 'models.priceWatch',
    sends: 'nothing: it only downloads a public price list',
    nothingFromNotebooks: true,
    privateOff: false,
    privateReason: 'It sends nothing from a notebook, so a private notebook does not change it.',
    quiet: { group: 'off', name: 'the price list check' },
  },
  {
    // FR1: the free catalogue's daily check (services/core/src/free). It reads two public lists with no key.
    id: 'free_check',
    label: 'Free models check',
    line: 'The free offers are read from OpenRouter’s public list and models.dev once a day.',
    row: 'models.free',
    sends: 'this computer’s address and the app’s name to OpenRouter and models.dev',
    nothingFromNotebooks: true,
    privateOff: false,
    privateReason: 'It sends nothing from a notebook, so a private notebook does not change it.',
    quiet: { group: 'off', name: 'the free models check' },
  },
  {
    id: 'update_check',
    label: 'Update check',
    line: 'The desktop app asks nvx.sh whether a newer version is ready. The check does not include your licence.',
    row: 'computer.updateChannel',
    sends: 'your app version, system and channel',
    nothingFromNotebooks: true,
    privateOff: false,
    privateReason: 'It sends nothing from a notebook, so a private notebook does not change it.',
    quiet: { group: 'off', name: 'update checks', plural: true },
  },
];

/* ---- what the Cockpit knows ------------------------------------------------------------------ */

/**
 * What the Cockpit has read. Every field is `undefined` until its read has arrived (the route is then
 * left out, and said to be unread, never called off). Once read, an empty list, `false` or `null` means
 * the route is off.
 */
export interface LeaveFacts {
  /** A private notebook was the last one open. */
  privateOpen?: boolean;
  /** What the person allowed in private notebooks (Settings → Private notebooks), by capability. */
  privateAllows?: Partial<Record<SwitchableCapability, boolean>>;
  /** Providers of the models that are ready and send prompts off this computer and your network. */
  cloudProviders?: readonly string[];
  /** Claude Code is installed, signed in and not switched off for this Core. */
  claudeCodeSignedIn?: boolean;
  /** The provider of each rented machine that is running, once per machine. */
  rentedNodes?: readonly string[];
  /** Hosted helper-model routes that are ready (their names). */
  hostedHelpers?: readonly string[];
  /** The meaning-search model in use when it is not on this computer or your network; null when it is. */
  remoteEmbedder?: string | null;
  /** The web search a fact-check would use first, when one is ready; null when none is. */
  webSearch?: string | null;
  /** Enabled, working tool servers at an address that is not on this computer or your network (their names). */
  remoteMcp?: readonly string[];
  /** The tool servers away from this computer that the open private notebook allows (Settings → Private notebooks). */
  privateMcpAllowed?: readonly string[];
  /** Sync is set up and uploading. */
  syncOn?: boolean;
  /** A memory remote is set and the hourly backup is on. */
  memoryBackupOn?: boolean;
  /** Claude Code is signed in and its own telemetry switch is on. */
  claudeTelemetryOn?: boolean;
  /** Consent is given and an address to send to exists. */
  usageStatsOn?: boolean;
  /** Prices are checked against OpenRouter's public list. */
  priceWatchOn?: boolean;
  /** The free catalogue's daily check is on (FR1). */
  freeCheckOn?: boolean;
  /** The desktop app's update channel; null in a browser tab, which checks for nothing. */
  updateChannel?: 'stable' | 'beta' | null;
}

/** "A", "A and B", "A, B and C", "A, B and 2 more". */
export function listWords(items: readonly string[], max = 3): string {
  const a = [...new Set(items.filter((s) => s.length > 0))];
  if (a.length <= 1) return a[0] ?? '';
  if (a.length <= max) return `${a.slice(0, -1).join(', ')} and ${a[a.length - 1]}`;
  return `${a.slice(0, max - 1).join(', ')} and ${a.length - (max - 1)} more`;
}

const PROVIDER_WORDS: Record<string, string> = { runpod: 'RunPod' };

/** "1 running on RunPod", "2 running on RunPod and Vast". */
function rentedWords(providers: readonly string[]): string {
  const names = providers.map((p) => PROVIDER_WORDS[p.toLowerCase()] ?? p);
  return `${providers.length} running on ${listWords(names)}`;
}

/**
 * A route's state in words when it is live, `null` when it was read and is off, `undefined` when its
 * read has not arrived.
 */
type StateOf = (f: LeaveFacts) => string | null | undefined;

const some = (list: readonly string[] | undefined, words: (l: readonly string[]) => string) =>
  list === undefined ? undefined : list.length > 0 ? words(list) : null;
const on = (flag: boolean | undefined, words: string) =>
  flag === undefined ? undefined : flag ? words : null;
const named = (name: string | null | undefined) => (name === undefined ? undefined : name ? name : null);

const STATE: Record<LeaveRouteId, StateOf> = {
  cloud_models: (f) => some(f.cloudProviders, (l) => listWords(l)),
  claude_code: (f) => on(f.claudeCodeSignedIn, 'Signed in'),
  rented_nodes: (f) => some(f.rentedNodes, rentedWords),
  helper_models: (f) => some(f.hostedHelpers, (l) => listWords(l)),
  meaning_search: (f) => named(f.remoteEmbedder),
  web_factcheck: (f) => named(f.webSearch),
  mcp_remote: (f) => some(f.remoteMcp, (l) => listWords(l)),
  sync: (f) => on(f.syncOn, 'On'),
  memory_backup: (f) => on(f.memoryBackupOn, 'Every hour'),
  claude_telemetry: (f) => on(f.claudeTelemetryOn, 'On'),
  usage_stats: (f) => on(f.usageStatsOn, 'On'),
  price_watch: (f) => on(f.priceWatchOn, 'On'),
  free_check: (f) => on(f.freeCheckOn, 'Once a day'),
  update_check: (f) =>
    f.updateChannel === undefined
      ? undefined
      : f.updateChannel === null
        ? null
        : `${f.updateChannel === 'beta' ? 'Beta' : 'Stable'} channel`,
};

/* ---- the answer ------------------------------------------------------------------------------- */

export interface LiveRoute {
  id: LeaveRouteId;
  label: string;
  line: string;
  row: string;
  /** E.g. "Anthropic and OpenAI", "Signed in", "On". */
  state: string;
  /** The row's whole sentence: the state, what goes out, and, where it is known, that no notebook content does. */
  words: string;
  /** Only while a private notebook is open, and only for a route that has something to say about it. */
  inPrivate?: { off: boolean; reason: string };
}

const wordsOf = (r: LeaveRoute, state: string): string => {
  const tail = r.nothingFromNotebooks && !/^nothing/.test(r.sends) ? ' Nothing from your notebooks.' : '';
  return `${state}. Sends ${r.sends}.${tail}`;
};

function inPrivate(r: LeaveRoute, f: LeaveFacts): LiveRoute['inPrivate'] {
  if (r.privateOff) {
    if (r.capability && f.privateAllows?.[r.capability] === true)
      return { off: false, reason: 'You allowed it in Settings.' };
    // The exception: tool servers the person allowed for the notebook that is open.
    if (r.id === 'mcp_remote') {
      const live = new Set(f.remoteMcp ?? []);
      const allowed = (f.privateMcpAllowed ?? []).filter((n) => live.has(n));
      if (allowed.length > 0)
        return {
          off: false,
          reason: `You allowed ${listWords(allowed)} for this notebook. Other tool servers away from this computer stay off.`,
        };
    }
    return { off: true, reason: r.privateReason };
  }
  return r.privateStays ? { off: false, reason: r.privateStays } : undefined;
}

/** The routes that are live now, most personal first. Unread routes are left out; so are routes that are off. */
export function liveRoutes(facts: LeaveFacts): LiveRoute[] {
  const out: LiveRoute[] = [];
  for (const r of LEAVE_ROUTES) {
    const state = STATE[r.id](facts);
    if (!state) continue;
    const priv = facts.privateOpen ? inPrivate(r, facts) : undefined;
    out.push({
      id: r.id,
      label: r.label,
      line: r.line,
      row: r.row,
      state,
      words: wordsOf(r, state),
      ...(priv && { inPrivate: priv }),
    });
  }
  return out;
}

/** Routes whose read has arrived and which are off, in the list's order. */
function quietRoutes(facts: LeaveFacts): LeaveRoute[] {
  return LEAVE_ROUTES.filter((r) => STATE[r.id](facts) === null);
}

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/**
 * Why nothing is live, in at most two sentences, for the routes that were read: "No cloud model or Claude
 * Code is connected. Sync and memory backup are not sending anything." Empty when nothing was read.
 */
export function quietWords(facts: LeaveFacts): string {
  const quiet = quietRoutes(facts);
  const connected = quiet.filter((r) => r.quiet.group === 'connected').map((r) => r.quiet.name);
  const off = quiet.filter((r) => r.quiet.group === 'off');
  const parts: string[] = [];
  if (connected.length) {
    const list =
      connected.length === 1
        ? (connected[0] as string)
        : `${connected.slice(0, -1).join(', ')} or ${connected[connected.length - 1]}`;
    parts.push(`No ${list} is connected.`);
  }
  if (off.length) {
    const names = off.map((r) => r.quiet.name);
    const list = names.length === 1 ? (names[0] as string) : listAll(names);
    const plural = off.length > 1 || off[0]?.quiet.plural === true;
    parts.push(`${capital(list)} ${plural ? 'are' : 'is'} not sending anything.`);
  }
  return parts.join(' ');
}

/** "A, B and C" with no cap on the length. */
function listAll(items: readonly string[]): string {
  return items.length <= 1
    ? (items[0] ?? '')
    : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

/* ---- addresses -------------------------------------------------------------------------------- */

const LAN_NAMES = /^[a-z0-9-]+\.(local|lan|home\.arpa)$/;

/**
 * Is this URL away from this computer and your network? The address as written: a name is never looked
 * up, so one that only points at a private address counts as away. This mirrors the rule Core applies to
 * models (services/core/src/engines/local.ts, which is the authority for them: ModelInfo.local); tool
 * servers carry no verdict from Core, so the Cockpit reads their address. No address is not away; one
 * that does not parse is.
 */
export function isOffMachineAddress(url: string | null | undefined): boolean {
  if (!url) return false;
  let host: string;
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return true;
  }
  if (host.endsWith('.')) host = host.slice(0, -1);
  if (host === 'localhost' || host.endsWith('.localhost')) return false;
  if (host.startsWith('[') && host.endsWith(']')) {
    const v6 = host.slice(1, -1);
    return !(v6 === '::1' || v6 === '::' || /^f[cd][0-9a-f]{2}:/.test(v6) || /^fe[89ab][0-9a-f]:/.test(v6));
  }
  const quad = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (quad) {
    const [a = 0, b = 0, c = 0, d = 0] = quad.slice(1).map(Number);
    if (a > 255 || b > 255 || c > 255 || d > 255) return true;
    const near =
      a === 127 ||
      a === 10 ||
      a === 0 ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 169 && b === 254) ||
      (a === 100 && b >= 64 && b <= 127);
    return !near;
  }
  return !LAN_NAMES.test(host);
}
