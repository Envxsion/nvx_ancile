/**
 * ------------------------------------------------------------------
 *  Title    |  What Undo cannot put back
 *  Ref      |  spec LB5 (item 6) · FB review 16 Nov,
 *           |  B7 and section 7
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Name, from a run's own tool calls, the things Undo does
 *           |  not reach: what leaves this computer (a push, a publish,
 *           |  a message sent, a write to a web address), processes
 *           |  started, an install (its folder is not stored), a
 *           |  database change, and a call to a connected tool that
 *           |  could do anything.
 *  How      |  `effectsOf` reads a step: the tool, its action and its
 *           |  arguments, or the command line a shell step ran. It
 *           |  gives a small list of `Effect`s; `coverLine` joins the
 *           |  list of a whole run with the folders and files the store
 *           |  does not hold into one plain sentence.
 *  Note     |  A guess that is too quiet is worse than one that is too
 *           |  loud: when a command might leave the computer it is
 *           |  named. Nothing here decides what a tool may do (that is
 *           |  permissions/decide).
 * ------------------------------------------------------------------
 */

export type EffectKind =
  | 'push'
  | 'publish'
  | 'message'
  | 'network'
  | 'install'
  | 'process'
  | 'database'
  | 'tool';

export interface Effect {
  kind: EffectKind;
  /** Short, in words: "npm install (node_modules)". */
  label: string;
  /** The step it came from. */
  call?: string;
}

const HTTP_WRITE = /^http\.(post|put|patch|delete)$/;
const SENDS = /\.(send|send_message|post_message|reply|forward|invite|broadcast|publish)$/;
const GIT_PUSH = /^git\.(push|push_force)$/;
const PR = /^github\.(pr|pull_request|issue|comment|release)_?(create|open|comment|merge|update)/;

const INSTALLERS =
  /(^|[\s;&|(])(npm|pnpm|yarn|bun|npx|pip3?|pipx|uv|poetry|cargo|go|gem|bundle|composer|dotnet|apt(?:-get)?|brew|choco|winget|scoop)\s+(?:-\S+\s+)*(install|i|ci|add|get|update|upgrade|restore|sync)\b/i;
const PUSH = /(^|[\s;&|(])git\s+(?:-\S+\s+(?:\S+\s+)?)*push\b/i;
const PUBLISH =
  /(^|[\s;&|(])(npm|pnpm|yarn|cargo|twine|gem|dotnet|docker|gh|vercel|netlify|flyctl|wrangler|firebase)\s+(?:-\S+\s+)*(publish|push|upload|release|deploy|nuget\s+push)\b/i;
const CURL_WRITE =
  /(^|[\s;&|(])(curl|wget|http|https|xh|iwr|irm|invoke-webrequest|invoke-restmethod)\b.*?(\s-X\s*(POST|PUT|PATCH|DELETE)|\s--request\s+(POST|PUT|PATCH|DELETE)|\s-d\s|\s--data\S*\s|\s-F\s|\s--form\s|\s-T\s|\s--upload-file\s|\s--post\S*\s|\s-Method\s+(Post|Put|Patch|Delete)|\s-Body\s)/i;
const MAIL = /(^|[\s;&|(])(sendmail|mail|mailx|mutt|msmtp|swaks)\b|Send-MailMessage/i;
const BACKGROUND =
  /(^|[\s;&|(])(nohup|setsid|disown|start-process|start\s+\/b|docker\s+(compose\s+)?up\s+-d|docker\s+run\s+(?:\S+\s+)*-d\b|pm2\s+start|forever\s+start)\b|\s&\s*$/i;
const DATABASE =
  /(^|[\s;&|(])(psql|mysql|sqlite3|mongosh|redis-cli|prisma\s+(migrate|db)|alembic\s+(upgrade|downgrade)|drizzle-kit\s+(push|migrate)|knex\s+migrate|rails\s+db:|rake\s+db:|flyway|liquibase|supabase\s+db)\b/i;

const installFolder = (m: string): string => {
  const w = m.toLowerCase();
  if (/^(pip3?|pipx|uv|poetry)$/.test(w)) return '.venv';
  if (w === 'cargo') return 'target';
  if (/^(npm|pnpm|yarn|bun|npx)$/.test(w)) return 'node_modules';
  return 'the machine';
};

/** What a shell step ran, as effects. `command` is the command line. */
export function commandEffects(command: string, call?: string): Effect[] {
  const out: Effect[] = [];
  const add = (kind: EffectKind, label: string) => out.push({ kind, label, ...(call && { call }) });
  const text = command.slice(0, 4_000);
  if (PUSH.test(text)) add('push', 'a git push');
  const pub = PUBLISH.exec(text);
  if (pub) add('publish', `${pub[2]?.toLowerCase()} ${pub[3]?.toLowerCase().split(/\s/)[0]}`);
  const inst = INSTALLERS.exec(text);
  if (inst) {
    const where = installFolder(inst[2] as string);
    add('install', `${inst[2]?.toLowerCase()} ${inst[3]?.toLowerCase()} (${where})`);
  }
  if (CURL_WRITE.test(text)) add('network', 'a write to a web address');
  if (MAIL.test(text)) add('message', 'a message sent');
  if (BACKGROUND.test(text)) add('process', 'a process started');
  if (DATABASE.test(text)) add('database', 'a database change');
  return out;
}

/** The command line a step carries, whatever the engine calls the argument. */
export function commandOf(args: unknown): string {
  if (!args || typeof args !== 'object') return '';
  const o = args as Record<string, unknown>;
  for (const k of ['command', 'cmd', 'script', 'code', 'line', 'input'] as const) {
    const v = o[k];
    if (typeof v === 'string' && v.trim()) return v;
    if (Array.isArray(v) && v.every((x) => typeof x === 'string')) return (v as string[]).join(' ');
  }
  return '';
}

/**
 * The effects of one step. `action` is a built-in tool's permission action (`git.push`), `tool` the name the
 * engine used, `mcp` true for a tool from a connected server, `background` true when the engine says it ran
 * the command in the background (Claude Code's Bash).
 */
export function effectsOf(step: {
  tool: string;
  action?: string;
  args?: unknown;
  mcp?: boolean;
  readOnly?: boolean;
  call?: string;
}): Effect[] {
  const out: Effect[] = [];
  const call = step.call;
  const add = (kind: EffectKind, label: string) => out.push({ kind, label, ...(call && { call }) });
  const a = step.action ?? '';
  if (GIT_PUSH.test(a)) add('push', 'a git push');
  else if (HTTP_WRITE.test(a)) add('network', 'a write to a web address');
  else if (SENDS.test(a)) add('message', 'a message sent');
  else if (PR.test(a)) add('message', 'a change on GitHub');
  else if (/send[_-]?(email|mail|message)|post[_-]?message|webhook/i.test(step.tool))
    add('message', 'a message sent');
  const cmd = commandOf(step.args);
  if (cmd) out.push(...commandEffects(cmd, call));
  const bg = step.args && typeof step.args === 'object' ? (step.args as Record<string, unknown>) : {};
  if (bg.run_in_background === true) add('process', 'a process started');
  if (step.mcp && !step.readOnly && !out.length) add('tool', 'a call to a connected tool');
  return out;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** Group effects of one kind into one phrase: "2 pushes", "npm install (node_modules)". */
function phrase(kind: EffectKind, items: Effect[]): string {
  const n = items.length;
  switch (kind) {
    case 'push':
      return plural(n, 'push', 'pushes');
    case 'publish': {
      const first = items[0]?.label ?? 'publish';
      return n === 1 ? first : `${n} publishes`;
    }
    case 'message':
      return n === 1 ? (items[0]?.label ?? '1 message sent') : `${n} messages sent`;
    case 'network':
      return plural(n, 'write to a web address', 'writes to web addresses');
    case 'process':
      return plural(n, 'process started', 'processes started');
    case 'database':
      return plural(n, 'database change');
    case 'tool':
      return plural(n, 'call to a connected tool', 'calls to connected tools');
    default: {
      // install: the distinct labels, since each names its folder.
      return [...new Set(items.map((i) => i.label))].join(', ');
    }
  }
}

export interface CoverInput {
  /** Files the run changed that the store can put back, counted by what the undo does. */
  restored: number;
  removed: number;
  effects: readonly Effect[];
  /** Protected files and files over 25 MB the run changed, and rebuildable folders it wrote into. */
  protectedCount: number;
  largePaths: readonly string[];
  /** Rebuildable folders the run changed (`dist`, `node_modules`): never stored, so named. */
  excludedFolders?: readonly string[];
  /** The folder is not under Undo (git is missing, or the disk was nearly full). */
  off?: 'git' | 'disk' | null;
}

export interface CoverLine {
  /** The sentence for the run card. */
  line: string;
  not_undone: string[];
}

/** "3 files put back. Not undone: 1 push, npm install (node_modules), 1 message sent." */
export function coverLine(c: CoverInput): CoverLine {
  const notUndone: string[] = [];
  const kinds: EffectKind[] = [
    'push',
    'publish',
    'message',
    'network',
    'install',
    'process',
    'database',
    'tool',
  ];
  for (const k of kinds) {
    const items = c.effects.filter((e) => e.kind === k);
    if (items.length) notUndone.push(phrase(k, items));
  }
  const named = (f: string) => c.effects.some((e) => e.kind === 'install' && e.label.includes(`(${f})`));
  const folders = (c.excludedFolders ?? []).filter((f) => !named(f));
  if (folders.length) notUndone.push(`${folders.join(', ')} (not stored)`);
  if (c.protectedCount)
    notUndone.push(
      plural(c.protectedCount, 'protected file (never stored)', 'protected files (never stored)'),
    );
  if (c.largePaths.length)
    notUndone.push(
      plural(c.largePaths.length, 'file over 25 MB (not stored)', 'files over 25 MB (not stored)'),
    );
  const put = c.restored + c.removed;
  let head: string;
  if (c.off === 'git') head = 'Undo is off: git is not installed.';
  else if (c.off === 'disk') head = 'Undo is paused: the disk is nearly full.';
  else if (put === 0) head = 'No files on this computer were changed.';
  else head = `${plural(put, 'file')} put back.`;
  const line = notUndone.length ? `${head} Not undone: ${notUndone.join(', ')}.` : head;
  return { line, not_undone: notUndone };
}
