/**
 * ------------------------------------------------------------------
 *  Title    |  What leaves this computer: tests
 *  Ref      |  ST1 §5.7 (spec ST1) · docs/privacy.md
 *  ID       |  contracts
 * ------------------------------------------------------------------
 *  Purpose  |  The list of routes is only useful if every one points at
 *           |  a real control, nothing is called live that is only
 *           |  possible, each fact turns on its own route and no other,
 *           |  and a private notebook marks exactly the routes it stops.
 * ------------------------------------------------------------------
 */
import { describe, expect, it } from 'vitest';
import { SWITCHABLE_CAPABILITIES } from '../src/privacy';
import {
  isOffMachineAddress,
  LEAVE_ROUTE_IDS,
  LEAVE_ROUTES,
  type LeaveFacts,
  type LeaveRouteId,
  listWords,
  liveRoutes,
  quietWords,
} from '../src/settings-leaves';
import { entryById, SETTING_GROUP_IDS } from '../src/settings-registry';

/** One fact each, set so its route is on and no other fact is given. */
const ONE: Record<LeaveRouteId, LeaveFacts> = {
  cloud_models: { cloudProviders: ['Anthropic', 'OpenAI'] },
  claude_code: { claudeCodeSignedIn: true },
  rented_nodes: { rentedNodes: ['runpod'] },
  helper_models: { hostedHelpers: ['Clef flash'] },
  meaning_search: { remoteEmbedder: 'text-embedding-3-small' },
  web_factcheck: { webSearch: 'Gemini with Google Search' },
  mcp_remote: { remoteMcp: ['Linear'] },
  sync: { syncOn: true },
  memory_backup: { memoryBackupOn: true },
  claude_telemetry: { claudeTelemetryOn: true },
  usage_stats: { usageStatsOn: true },
  price_watch: { priceWatchOn: true },
  free_check: { freeCheckOn: true },
  update_check: { updateChannel: 'stable' },
};

/** Every fact switched on at once. */
const ALL: LeaveFacts = Object.assign({}, ...Object.values(ONE));

/** The same facts, each read and off. */
const NONE: LeaveFacts = {
  cloudProviders: [],
  claudeCodeSignedIn: false,
  rentedNodes: [],
  hostedHelpers: [],
  remoteEmbedder: null,
  webSearch: null,
  remoteMcp: [],
  syncOn: false,
  memoryBackupOn: false,
  claudeTelemetryOn: false,
  usageStatsOn: false,
  priceWatchOn: false,
  freeCheckOn: false,
  updateChannel: null,
};

const ids = (facts: LeaveFacts) => liveRoutes(facts).map((r) => r.id);

describe('the list of routes', () => {
  it('names each route once, and the model has the ids it lists', () => {
    expect(LEAVE_ROUTES.map((r) => r.id)).toEqual([...LEAVE_ROUTE_IDS]);
    expect(new Set(LEAVE_ROUTE_IDS).size).toBe(LEAVE_ROUTE_IDS.length);
  });

  it('points every route at a real row of the registry, in a group that is a page', () => {
    for (const r of LEAVE_ROUTES) {
      const entry = entryById(r.row);
      expect(entry, `${r.id} → ${r.row}`).toBeDefined();
      expect(SETTING_GROUP_IDS).toContain(entry?.group);
    }
  });

  it('gives the private-notebook switch only to a capability a person can change', () => {
    for (const r of LEAVE_ROUTES.filter((x) => x.capability)) {
      expect(SWITCHABLE_CAPABILITIES).toContain(r.capability);
      expect(r.privateOff, r.id).toBe(true);
    }
  });

  it('has no route that carries on in a private notebook by surprise: tool servers and the backup are off there', () => {
    expect(LEAVE_ROUTES.filter((r) => !r.privateOff && r.privateStays).map((r) => r.id)).toEqual([]);
    for (const id of ['mcp_remote', 'memory_backup'] as const)
      expect(LEAVE_ROUTES.find((r) => r.id === id)?.privateOff, id).toBe(true);
  });

  it('says in the update check that it does not include the licence', () => {
    const r = LEAVE_ROUTES.find((x) => x.id === 'update_check');
    expect(r?.line).toBe(
      'The desktop app asks nvx.sh whether a newer version is ready. The check does not include your licence.',
    );
    expect(r?.sends).not.toMatch(/licen[cs]e/);
  });

  it('lists the routes that send nothing from a notebook, and says so', () => {
    expect(LEAVE_ROUTES.filter((r) => r.nothingFromNotebooks).map((r) => r.id)).toEqual([
      'usage_stats',
      'price_watch',
      'free_check',
      'update_check',
    ]);
    const lines = Object.fromEntries(liveRoutes(ALL).map((r) => [r.id, r.words]));
    expect(lines.usage_stats).toContain('Nothing from your notebooks.');
    expect(lines.update_check).toContain('Nothing from your notebooks.');
    // Already says it in its own words: not said twice.
    expect(lines.price_watch).toBe('On. Sends nothing: it only downloads a public price list.');
    // FR1: the free models check names what the two services see.
    expect(lines.free_check).toBe(
      'Once a day. Sends this computer’s address and the app’s name to OpenRouter and models.dev. Nothing from your notebooks.',
    );
    expect(lines.cloud_models).not.toContain('Nothing from your notebooks');
  });

  it('follows the copy rules: sentences end with a full stop, no em dashes, sentence case', () => {
    for (const r of LEAVE_ROUTES) {
      for (const s of [r.line, r.privateReason, r.privateStays ?? '']) {
        expect(s, `${r.id}: ${s}`).not.toMatch(/[\u2014–]/);
        if (s) expect(s.endsWith('.'), `${r.id}: ${s}`).toBe(true);
      }
      expect(r.label, r.id).not.toMatch(/[\u2014–]/);
      expect(r.label.charAt(0), r.id).toBe(r.label.charAt(0).toUpperCase());
      // Sentence case: no word after the first starts with a capital unless it is part of a name.
      const NAMES = ['Code', 'Code’s'];
      expect(
        r.label
          .split(' ')
          .slice(1)
          .filter((w) => /^[A-Z][a-z]/.test(w) && !NAMES.includes(w)),
        r.id,
      ).toEqual([]);
    }
  });
});

describe('what is live', () => {
  it('is nothing from empty facts, and nothing from facts that were read and are off', () => {
    expect(liveRoutes({})).toEqual([]);
    expect(liveRoutes(NONE)).toEqual([]);
  });

  it.each(LEAVE_ROUTE_IDS)('turns on only %s from its own fact', (id) => {
    expect(ids(ONE[id])).toEqual([id]);
  });

  it('turns on every route when every fact is on, most personal first', () => {
    expect(ids(ALL)).toEqual([...LEAVE_ROUTE_IDS]);
  });

  it('does not call a route live when it is only possible', () => {
    // A key with no model ready, a remote with the backup off, a channel in a browser tab.
    expect(ids({ ...NONE, cloudProviders: [], memoryBackupOn: false, updateChannel: null })).toEqual([]);
  });

  it('leaves out a route that has not been read, and keeps the ones that have', () => {
    const { cloudProviders: _unread, ...rest } = ALL;
    expect(ids(rest)).toEqual(LEAVE_ROUTE_IDS.filter((x) => x !== 'cloud_models'));
  });

  it('says the state in a few words', () => {
    const state = (f: LeaveFacts) => liveRoutes(f)[0]?.state;
    expect(state({ cloudProviders: ['Anthropic', 'OpenAI'] })).toBe('Anthropic and OpenAI');
    expect(state({ cloudProviders: ['Anthropic', 'OpenAI', 'Google', 'xAI', 'Mistral'] })).toBe(
      'Anthropic, OpenAI and 3 more',
    );
    expect(state({ rentedNodes: ['runpod', 'runpod'] })).toBe('2 running on RunPod');
    expect(state({ remoteMcp: ['Linear', 'Notion', 'Sentry'] })).toBe('Linear, Notion and Sentry');
    expect(state({ updateChannel: 'beta' })).toBe('Beta channel');
    expect(state({ claudeCodeSignedIn: true })).toBe('Signed in');
  });

  it('writes a whole sentence for the row: the state, then what goes out', () => {
    expect(liveRoutes(ONE.cloud_models)[0]?.words).toBe(
      'Anthropic and OpenAI. Sends your messages and the text a reply draws on.',
    );
    expect(liveRoutes(ONE.claude_code)[0]?.words).toBe(
      'Signed in. Sends your messages and the files it reads, to Anthropic.',
    );
  });

  it('carries the row that controls each, for a link', () => {
    for (const r of liveRoutes(ALL)) expect(r.row).toBe(LEAVE_ROUTES.find((x) => x.id === r.id)?.row);
  });
});

describe('in a private notebook', () => {
  it('says nothing about private notebooks while none is open', () => {
    expect(liveRoutes(ALL).filter((r) => r.inPrivate)).toEqual([]);
    expect(liveRoutes({ ...ALL, privateOpen: false }).filter((r) => r.inPrivate)).toEqual([]);
  });

  it('marks exactly the routes a private notebook stops', () => {
    const live = liveRoutes({ ...ALL, privateOpen: true });
    const off = live.filter((r) => r.inPrivate?.off).map((r) => r.id);
    expect(off).toEqual(LEAVE_ROUTES.filter((r) => r.privateOff).map((r) => r.id));
    expect(off).toEqual([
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
    ]);
    // Every one that is marked says why, in a sentence.
    for (const r of live.filter((x) => x.inPrivate?.off))
      expect(r.inPrivate?.reason.length).toBeGreaterThan(10);
  });

  it('carries no route on by surprise', () => {
    const stays = liveRoutes({ ...ALL, privateOpen: true }).filter((r) => r.inPrivate && !r.inPrivate.off);
    expect(stays.map((r) => r.id)).toEqual([]);
  });

  it('shows the tool servers the person allowed for the open notebook, and only those that are live', () => {
    const f = { ...ALL, privateOpen: true, remoteMcp: ['Linear', 'Notion'] };
    const none = liveRoutes(f).find((r) => r.id === 'mcp_remote')?.inPrivate;
    expect(none?.off).toBe(true);
    expect(none?.reason).toMatch(/unless you allow that server/);
    const some = liveRoutes({ ...f, privateMcpAllowed: ['Linear', 'Gone'] }).find(
      (r) => r.id === 'mcp_remote',
    );
    expect(some?.inPrivate?.off).toBe(false);
    expect(some?.inPrivate?.reason).toContain('Linear');
    expect(some?.inPrivate?.reason).not.toContain('Gone');
    expect(some?.inPrivate?.reason).toContain('Other tool servers away from this computer stay off.');
  });

  it('says nothing for a route that sends nothing from a notebook', () => {
    const live = liveRoutes({ ...ALL, privateOpen: true });
    for (const id of ['usage_stats', 'price_watch', 'free_check', 'update_check'] as const)
      expect(live.find((r) => r.id === id)?.inPrivate).toBeUndefined();
  });

  it('lifts the stop for a route the person allowed in Settings, and only that one', () => {
    const live = liveRoutes({ ...ALL, privateOpen: true, privateAllows: { decisions_off_machine: true } });
    expect(live.find((r) => r.id === 'helper_models')?.inPrivate?.off).toBe(false);
    expect(live.find((r) => r.id === 'web_factcheck')?.inPrivate?.off).toBe(true);
    // A switch that is off lifts nothing.
    const still = liveRoutes({ ...ALL, privateOpen: true, privateAllows: { decisions_off_machine: false } });
    expect(still.find((r) => r.id === 'helper_models')?.inPrivate?.off).toBe(true);
  });

  it('marks nothing that is not live', () => {
    expect(liveRoutes({ ...NONE, privateOpen: true })).toEqual([]);
  });
});

describe('why nothing is live', () => {
  it('says nothing before anything was read', () => {
    expect(quietWords({})).toBe('');
  });

  it('names only the routes that were read and are off', () => {
    expect(quietWords({ cloudProviders: [], claudeCodeSignedIn: false })).toBe(
      'No cloud model or Claude Code is connected.',
    );
    expect(quietWords({ syncOn: false })).toBe('Sync is not sending anything.');
    expect(quietWords({ usageStatsOn: false })).toBe('Usage stats are not sending anything.');
  });

  it('is two sentences when everything was read and is off', () => {
    expect(quietWords(NONE)).toBe(
      'No cloud model, Claude Code, rented machine, hosted helper model, provider for meaning search, web search for fact-checks or remote tool server is connected. ' +
        'Sync, memory backup, Claude Code’s own usage reporting, usage stats, the price list check, the free models check and update checks are not sending anything.',
    );
  });

  it('leaves a live route out of it', () => {
    expect(quietWords({ ...NONE, cloudProviders: ['Anthropic'], syncOn: true })).not.toMatch(
      /cloud model|Sync/,
    );
  });
});

describe('listWords', () => {
  it('joins in plain English and drops repeats', () => {
    expect(listWords([])).toBe('');
    expect(listWords(['A'])).toBe('A');
    expect(listWords(['A', 'B'])).toBe('A and B');
    expect(listWords(['A', 'B', 'C'])).toBe('A, B and C');
    expect(listWords(['A', 'B', 'C', 'D'])).toBe('A, B and 2 more');
    expect(listWords(['A', 'A', 'B'])).toBe('A and B');
  });
});

describe('isOffMachineAddress', () => {
  it.each([
    'http://localhost:3000/mcp',
    'http://127.0.0.1:8080',
    'http://[::1]:9000',
    'http://10.0.0.5/mcp',
    'http://172.16.0.1',
    'http://172.31.255.255',
    'http://192.168.1.20:11434/v1',
    'http://169.254.10.10',
    'http://100.100.1.1',
    'http://nas.local/mcp',
    'http://box.lan',
    'http://printer.home.arpa',
    'http://[fd12:3456::1]',
    'http://[fe80::1]',
  ])('keeps %s on this computer or your network', (url) => {
    expect(isOffMachineAddress(url)).toBe(false);
  });

  it.each([
    'https://mcp.linear.app/sse',
    'http://8.8.8.8',
    'http://172.32.0.1',
    'http://172.15.0.1',
    'http://100.128.0.1',
    'http://192.169.1.1',
    'http://example.com',
    // A name is never looked up: this one merely points at a private address.
    'http://myserver.example.com',
    'http://[2001:db8::1]',
    'not a url',
  ])('counts %s as away', (url) => {
    expect(isOffMachineAddress(url)).toBe(true);
  });

  it('has nothing to say about a server with no address', () => {
    expect(isOffMachineAddress(null)).toBe(false);
    expect(isOffMachineAddress(undefined)).toBe(false);
    expect(isOffMachineAddress('')).toBe(false);
  });
});
