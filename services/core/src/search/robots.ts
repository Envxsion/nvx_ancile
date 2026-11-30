/**
 * ------------------------------------------------------------------
 *  Title    |  robots.txt, obeyed
 *  Ref      |  WB2 §3 (robots.txt) · RFC 9309
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  An automatic read (an agent's read_page, a fact check,
 *           |  the top pages of a search) is crawling by proxy, so it
 *           |  obeys the site's robots.txt. A page the person opens
 *           |  themselves is browsing, not crawling. There is no
 *           |  setting to ignore it.
 *  How      |  RFC 9309: the groups whose user-agent names our product
 *           |  token (NVXAncile), else the `*` groups; the longest
 *           |  matching rule wins, and Allow wins a tie; `*` matches
 *           |  any run of characters and `$` ends a pattern;
 *           |  /robots.txt itself is always allowed. Fetching it: a
 *           |  2xx is read; a 4xx means no rules; a 5xx, a timeout or
 *           |  an unreachable site means nothing may be read (the RFC's
 *           |  "complete disallow"). Kept a day per origin, at most
 *           |  500 KiB read (the RFC's floor).
 *  Note     |  "Not a form of access authorization" (RFC 9309): it is
 *           |  manners, and we keep them.
 * ------------------------------------------------------------------
 */

export const ROBOTS_TOKEN = 'nvxancile';
export const ROBOTS_MAX_BYTES = 500 * 1024;
export const ROBOTS_TTL_MS = 24 * 3_600_000;

interface Rule {
  allow: boolean;
  path: string;
}

interface Group {
  agents: string[];
  rules: Rule[];
}

/** The groups of a robots.txt, as written. */
export function parseRobots(text: string): Group[] {
  const groups: Group[] = [];
  let current: Group | null = null;
  let lastWasAgent = false;
  for (const raw of text.split(/\r\n|\r|\n/)) {
    const line = raw.replace(/#.*$/, '').trim();
    const m = /^([A-Za-z-]+)\s*:\s*(.*)$/.exec(line);
    if (!m) continue;
    const field = (m[1] as string).toLowerCase();
    const value = (m[2] as string).trim();
    if (field === 'user-agent') {
      if (!current || !lastWasAgent) {
        current = { agents: [], rules: [] };
        groups.push(current);
      }
      current.agents.push(value.toLowerCase());
      lastWasAgent = true;
    } else if ((field === 'allow' || field === 'disallow') && current) {
      lastWasAgent = false;
      // An empty Disallow allows everything: no rule.
      if (value) current.rules.push({ allow: field === 'allow', path: value });
    } else lastWasAgent = false;
  }
  return groups;
}

const patternCache = new Map<string, RegExp>();

function matcher(path: string): RegExp {
  let re = patternCache.get(path);
  if (!re) {
    const ends = path.endsWith('$');
    const body = (ends ? path.slice(0, -1) : path)
      .split('*')
      .map((s) => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&'))
      .join('.*');
    re = new RegExp(`^${body}${ends ? '$' : ''}`);
    if (patternCache.size > 2_000) patternCache.clear();
    patternCache.set(path, re);
  }
  return re;
}

/** May `pathAndQuery` be read by `token` under these rules? */
export function robotsAllow(text: string, pathAndQuery: string, token = ROBOTS_TOKEN): boolean {
  if (pathAndQuery === '/robots.txt') return true;
  const groups = parseRobots(text);
  const ours = groups.filter((g) => g.agents.some((a) => (a.split('/')[0] ?? a).trim() === token));
  const chosen = ours.length ? ours : groups.filter((g) => g.agents.includes('*'));
  let best: Rule | null = null;
  for (const g of chosen)
    for (const r of g.rules) {
      if (!matcher(r.path).test(pathAndQuery)) continue;
      if (!best || r.path.length > best.path.length || (r.path.length === best.path.length && r.allow))
        best = r;
    }
  return best ? best.allow : true;
}

/** What a robots.txt fetch came to: its text, or the RFC's verdict for a site with none or one out of reach. */
export type RobotsFile = { kind: 'text'; text: string } | { kind: 'allow_all' } | { kind: 'disallow_all' };

export function robotsVerdict(file: RobotsFile, pathAndQuery: string): boolean {
  if (file.kind === 'allow_all') return true;
  if (file.kind === 'disallow_all') return pathAndQuery === '/robots.txt';
  return robotsAllow(file.text, pathAndQuery);
}
