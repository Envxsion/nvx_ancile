/**
 * ------------------------------------------------------------------
 *  Title    |  A finished turn's work, in one line
 *  Ref      |  design note: calm thread · thread/ToolSteps.tsx
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  "4 steps · 12s" says how much and nothing about what.
 *           |  "Edited 4 files, ran 1 command, read 1 file, and
 *           |  searched twice" says what, so a long turn can stay
 *           |  folded and still be understood.
 *  How      |  countSteps() sorts a turn's tool calls into a few
 *           |  families by their kind (contracts steps.ts, the same
 *           |  for every engine) and counts files by distinct path,
 *           |  not by call: three edits to one file are one file.
 *           |  summariseSteps() turns the counts into words, in a
 *           |  fixed order (changes first, then commands, then
 *           |  looking); workedFor() says how long it took.
 *  Note     |  Pure. British spelling, plain words. Objects are
 *           |  counted in digits ("1 file", "4 files"); how often is
 *           |  a word for once and twice ("searched twice") and digits
 *           |  after ("3 times"). More than four families fold the
 *           |  tail into "and N other steps": the line stays one line.
 * ------------------------------------------------------------------
 */

import { toolKind } from '@nvx/contracts/steps';

export interface StepLike {
  tool: string;
  args: unknown;
}

export interface StepCounts {
  /** Distinct files edited or written. */
  edited: number;
  deleted: number;
  /** Commands run: a shell, a watched process, a Python run. */
  ran: number;
  /** Distinct files read. */
  read: number;
  /** Looks through the project: a search for text or names, a folder listing. */
  searched: number;
  /** Searches of the web. */
  web: number;
  /** Pages fetched. */
  pages: number;
  subagents: number;
  /** Updates to the plan. */
  plans: number;
  images: number;
  /** Anything else: another tool, a skill, a tool lookup. */
  other: number;
  total: number;
}

const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null);

/** The file a call names, if it names one, however the engine spelled it. */
function pathOf(args: unknown): string | null {
  if (!args || typeof args !== 'object' || Array.isArray(args)) return null;
  const a = args as Record<string, unknown>;
  const raw = str(a.file_path) ?? str(a.notebook_path) ?? str(a.path) ?? str(a.filePath);
  // One file however it is written: slashes, case on a case-insensitive disk are not told apart here, slashes are.
  return raw ? raw.replaceAll('\\', '/') : null;
}

export function countSteps(steps: readonly StepLike[]): StepCounts {
  const c: StepCounts = {
    edited: 0,
    deleted: 0,
    ran: 0,
    read: 0,
    searched: 0,
    web: 0,
    pages: 0,
    subagents: 0,
    plans: 0,
    images: 0,
    other: 0,
    total: steps.length,
  };
  const edited = new Set<string>();
  const read = new Set<string>();
  steps.forEach((s, i) => {
    // A call with no path (a patch) is a file of its own: it cannot be told apart from another.
    const file = pathOf(s.args) ?? `#${i}`;
    switch (toolKind(s.tool)) {
      case 'edit':
      case 'multiedit':
      case 'notebook':
      case 'patch':
      case 'write':
        edited.add(file);
        break;
      case 'delete':
        c.deleted++;
        break;
      case 'shell':
      case 'monitor':
      case 'python':
        c.ran++;
        break;
      case 'read':
        read.add(file);
        break;
      case 'grep':
      case 'glob':
      case 'list':
        c.searched++;
        break;
      case 'search':
        c.web++;
        break;
      case 'fetch':
        c.pages++;
        break;
      case 'agent':
        c.subagents++;
        break;
      case 'todo':
        c.plans++;
        break;
      case 'image':
        c.images++;
        break;
      default:
        c.other++;
    }
  });
  c.edited = edited.size;
  c.read = read.size;
  return c;
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
/** How often: once, twice, then "3 times". */
const times = (n: number) => (n === 1 ? 'once' : n === 2 ? 'twice' : `${n} times`);

/** The families that have anything, in the order they are said, each as a clause that starts with its verb. */
function clauses(c: StepCounts): { text: string; steps: number }[] {
  const out: { text: string; steps: number }[] = [];
  const add = (n: number, text: string) => n > 0 && out.push({ text, steps: n });
  add(c.edited, `edited ${plural(c.edited, 'file', 'files')}`);
  add(c.deleted, `deleted ${plural(c.deleted, 'file', 'files')}`);
  add(c.ran, `ran ${plural(c.ran, 'command', 'commands')}`);
  add(c.read, `read ${plural(c.read, 'file', 'files')}`);
  add(c.searched, `searched ${times(c.searched)}`);
  add(c.web, `searched the web ${times(c.web)}`);
  add(c.pages, `fetched ${plural(c.pages, 'page', 'pages')}`);
  add(c.subagents, `asked ${plural(c.subagents, 'subagent', 'subagents')}`);
  add(c.plans, c.plans === 1 ? 'updated the plan' : `updated the plan ${times(c.plans)}`);
  add(c.images, `made ${plural(c.images, 'image', 'images')}`);
  add(c.other, `used ${plural(c.other, 'other tool', 'other tools')}`);
  return out;
}

/** The most families said before the rest fold into "and N other steps". */
export const MAX_CLAUSES = 4;

/** "Edited 4 files, ran 1 command, read 1 file, and searched twice". Empty for no steps. */
export function summariseSteps(steps: readonly StepLike[]): string {
  const all = clauses(countSteps(steps));
  if (!all.length) return '';
  // Over the limit: keep three, and say how many steps the rest were.
  const shown =
    all.length > MAX_CLAUSES
      ? [
          ...all.slice(0, MAX_CLAUSES - 1).map((x) => x.text),
          `${plural(
            all.slice(MAX_CLAUSES - 1).reduce((n, x) => n + x.steps, 0),
            'other step',
            'other steps',
          )}`,
        ]
      : all.map((x) => x.text);
  const joined =
    shown.length === 1
      ? (shown[0] as string)
      : shown.length === 2
        ? `${shown[0]} and ${shown[1]}`
        : `${shown.slice(0, -1).join(', ')}, and ${shown.at(-1)}`;
  return joined.charAt(0).toUpperCase() + joined.slice(1);
}

/** Seconds as a person reads them: "3s", "1m 27s", "1h 4m". */
export function elapsed(ms: number): string {
  const sec = Math.max(0, Math.floor(ms / 1000));
  if (sec < 60) return `${sec}s`;
  const m = Math.floor(sec / 60);
  if (m < 60) return `${m}m ${sec % 60}s`;
  return `${Math.floor(m / 60)}h ${m % 60}m`;
}

/** "Worked for 1m 3s": how long the steps took, or nothing under a second. */
export const workedFor = (ms: number): string => (ms >= 1000 ? `Worked for ${elapsed(ms)}` : '');
