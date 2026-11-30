/**
 * ------------------------------------------------------------------
 *  Title    |  Old Settings and Admin addresses
 *  Ref      |  ST1 §3, §10 (spec ST1)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Moving Settings into nine groups and Health, and taking
 *           |  Admin away, must not break a bookmark, a link in an old
 *           |  guide step, a notice Core sent or the palette:
 *           |  /settings/appearance, /layout, /composer, /keyboard,
 *           |  /advanced and the pages that were groups of their own
 *           |  (/settings/keys, /usage, ...), and every /admin/<page>,
 *           |  each land on the group and row that took them, keeping
 *           |  any filter the address carried.
 *  How      |  The router asks before the page loads, so there is no
 *           |  flash of the wrong page. These are the same tables as
 *           |  LEGACY_GROUPS and ADMIN_HOMES in the contracts
 *           |  registry, kept here so the first download does not
 *           |  carry the registry; a test keeps the two equal and
 *           |  checks that every address names a row.
 * ------------------------------------------------------------------
 */

export const LEGACY_GROUP_REDIRECTS: Readonly<Record<string, { group: string; hash?: string }>> = {
  appearance: { group: 'look' },
  layout: { group: 'look', hash: 'layout-and-bars' },
  composer: { group: 'reading', hash: 'writing' },
  keyboard: { group: 'accessibility', hash: 'keyboard' },
  advanced: { group: 'look', hash: 'effects' },
  keys: { group: 'models', hash: 'apiKeys' },
  'claude-code': { group: 'models', hash: 'claudeAccount' },
  usage: { group: 'models', hash: 'planLimits' },
  decisions: { group: 'models', hash: 'helperRoutes' },
  sources: { group: 'knowledge', hash: 'sources' },
  auto: { group: 'privacy', hash: 'reviewerCheck' },
  'private-notebooks': { group: 'privacy', hash: 'privatePolicy' },
  lab: { group: 'extensions', hash: 'codingLab' },
  storage: { group: 'computer', hash: 'storage' },
  trash: { group: 'computer', hash: 'trash' },
  sync: { group: 'computer', hash: 'sync' },
  desktop: { group: 'computer', hash: 'closeAction' },
};

interface AdminHome {
  group: string;
  hash?: string;
  search?: Readonly<Record<string, string>>;
  rename?: Readonly<Record<string, string>>;
}

export const ADMIN_REDIRECTS: Readonly<Record<string, AdminHome>> = {
  health: { group: 'health' },
  compute: { group: 'models', hash: 'nodes' },
  diagnostics: { group: 'health', hash: 'diagnostics' },
  logs: { group: 'health', hash: 'logs', search: { tab: 'logs' }, rename: { q: 'find' } },
  traces: { group: 'health', hash: 'traces', search: { tab: 'traces' }, rename: { q: 'find' } },
  permissions: { group: 'privacy', hash: 'grants' },
  grants: { group: 'privacy', hash: 'grants' },
  decisions: { group: 'health', hash: 'approvalsLog', search: { tab: 'approvals' } },
  memory: { group: 'knowledge', hash: 'memory' },
  models: { group: 'models', hash: 'modelsList' },
  routing: { group: 'models', hash: 'routing' },
  plugins: { group: 'extensions', hash: 'plugins' },
  automations: { group: 'extensions', hash: 'automations' },
  license: { group: 'computer', hash: 'licence' },
  licence: { group: 'computer', hash: 'licence' },
  fleet: { group: 'models', hash: 'gpuFleet' },
  team: { group: 'computer', hash: 'team' },
  insights: { group: 'models', hash: 'insights' },
  'engine-insights': { group: 'models', hash: 'engineInsights' },
  'flow-lab': { group: 'extensions', hash: 'flowLab' },
  'context-packs': { group: 'knowledge', hash: 'contextPacks' },
};

/**
 * Where /admin/<section>?<search>#<hash> goes now: the group, the row's address, and the filters the new
 * panel reads. An unknown section lands on Health, the old Admin front page, so no old link is a dead end.
 */
export function adminTarget(
  section: string | undefined,
  search: Record<string, unknown> = {},
  hash = '',
): { group: string; hash: string; search: Record<string, string> } {
  const home = (section && ADMIN_REDIRECTS[section]) || ADMIN_REDIRECTS.health;
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(search)) {
    if (typeof v !== 'string' && typeof v !== 'number' && typeof v !== 'boolean') continue;
    const text = String(v);
    if (text) out[home?.rename?.[k] ?? k] = text;
  }
  // The address already names the view (a filter the old page carried wins over the default one).
  for (const [k, v] of Object.entries(home?.search ?? {})) out[k] ??= v;
  return { group: home?.group ?? 'health', hash: hash.replace(/^#/, '') || (home?.hash ?? ''), search: out };
}
