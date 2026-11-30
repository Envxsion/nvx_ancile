/**
 * ------------------------------------------------------------------
 *  Title    |  A2UI values: bindings and the closed function list
 *  Ref      |  roadmap XP7 · spec DI3 §8
 *  ID       |  contracts
 * ------------------------------------------------------------------
 *  Purpose  |  Read the value a component holds when A2UI 1.0 says it
 *           |  as a literal, a data binding (`{ "@path": "/x" }`) or a
 *           |  call of one of the basic catalogue's functions, the
 *           |  same way for the Cockpit's renderer and for the text
 *           |  form Core keeps of a surface from outside.
 *  How      |  resolveValue(v, ctx) is pure. A path with no leading
 *           |  slash is relative to the item a list template is on
 *           |  (ctx.scope). The functions are the closed list the
 *           |  catalogue names, each a small pure function over its
 *           |  arguments: required, length, numeric, email, and, or,
 *           |  not, formatString (paths only inside ${...}),
 *           |  formatNumber, formatCurrency, formatDate (a small set
 *           |  of tokens), pluralize, and `@index`. `regex` is not run
 *           |  (the dialect's rules need a safe engine), `openUrl` is
 *           |  an action and not a value, and anything else gives
 *           |  undefined. Nothing here reads a clock, the network or
 *           |  anything but the data it is handed, and no function
 *           |  can run longer than its input is long.
 *  Note     |  A value from outside is data: every result is a plain
 *           |  string, number, boolean, array or object.
 * ------------------------------------------------------------------
 */

export interface ValueCtx {
  /** Read a data model path (absolute). */
  read(path: string): unknown;
  /** The path of the list item a template is on ('' at the top). */
  scope?: string;
  /** The 0-based index of that item, for `@index`. */
  index?: number;
}

export interface A2uiBinding {
  '@path': string;
}
export interface A2uiCall {
  '@call': string;
  args?: Record<string, unknown>;
}

export const isBinding = (v: unknown): v is A2uiBinding =>
  typeof v === 'object' && v !== null && typeof (v as { '@path'?: unknown })['@path'] === 'string';
export const isCall = (v: unknown): v is A2uiCall =>
  typeof v === 'object' && v !== null && typeof (v as { '@call'?: unknown })['@call'] === 'string';

/** An absolute path for a bound path, given the item a template is on. */
export const absolutePath = (path: string, scope = ''): string =>
  path.startsWith('/') ? path : `${scope.replace(/\/+$/, '')}/${path}`;

const MAX_STRING = 20_000;
const MAX_DEPTH = 8;

const num = (v: unknown): number | undefined => {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : Number.NaN;
  return Number.isFinite(n) ? n : undefined;
};

const text = (v: unknown): string => {
  if (v === undefined || v === null) return '';
  if (typeof v === 'string') return v;
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  return '';
};

const present = (v: unknown): boolean =>
  !(v === undefined || v === null || v === '' || (Array.isArray(v) && v.length === 0));

const DATE_TOKENS: Record<string, (d: Date) => string> = {
  yyyy: (d) => String(d.getUTCFullYear()),
  yy: (d) => String(d.getUTCFullYear()).slice(-2),
  MMMM: (d) => d.toLocaleString('en-GB', { month: 'long', timeZone: 'UTC' }),
  MMM: (d) => d.toLocaleString('en-GB', { month: 'short', timeZone: 'UTC' }),
  MM: (d) => String(d.getUTCMonth() + 1).padStart(2, '0'),
  M: (d) => String(d.getUTCMonth() + 1),
  dd: (d) => String(d.getUTCDate()).padStart(2, '0'),
  d: (d) => String(d.getUTCDate()),
  EEEE: (d) => d.toLocaleString('en-GB', { weekday: 'long', timeZone: 'UTC' }),
  E: (d) => d.toLocaleString('en-GB', { weekday: 'short', timeZone: 'UTC' }),
  HH: (d) => String(d.getUTCHours()).padStart(2, '0'),
  H: (d) => String(d.getUTCHours()),
  hh: (d) => String(d.getUTCHours() % 12 || 12).padStart(2, '0'),
  h: (d) => String(d.getUTCHours() % 12 || 12),
  mm: (d) => String(d.getUTCMinutes()).padStart(2, '0'),
  a: (d) => (d.getUTCHours() < 12 ? 'am' : 'pm'),
};
const DATE_RE = new RegExp(`'[^']*'|${Object.keys(DATE_TOKENS).join('|')}`, 'g');

function formatDate(value: unknown, pattern: string): string | undefined {
  const raw = typeof value === 'number' ? value : typeof value === 'string' ? Date.parse(value) : Number.NaN;
  const d = new Date(raw);
  if (!Number.isFinite(d.getTime())) return undefined;
  return pattern
    .slice(0, 80)
    .replace(DATE_RE, (t) => (t.startsWith("'") ? t.slice(1, -1) : (DATE_TOKENS[t]?.(d) ?? t)));
}

/** What `${...}` holds: a path (absolute, or relative to the item). Nothing else is read. */
function interpolate(s: string, ctx: ValueCtx): string {
  return s.replace(/\\\$\{|\$\{([^}]{1,200})\}/g, (_m, expr: string | undefined) => {
    if (expr === undefined) return '${';
    const v = ctx.read(absolutePath(expr.trim(), ctx.scope ?? ''));
    return text(v);
  });
}

function call(c: A2uiCall, ctx: ValueCtx, depth: number): unknown {
  const a = c.args ?? {};
  const arg = (k: string) => resolveValue(a[k], ctx, depth + 1);
  switch (c['@call']) {
    case '@index':
      return (ctx.index ?? 0) + (num(arg('offset')) ?? 0);
    case 'required':
      return present(arg('value'));
    case 'length': {
      const v = arg('value');
      const n = typeof v === 'string' || Array.isArray(v) ? v.length : 0;
      const min = num(a.min);
      const max = num(a.max);
      return (min === undefined || n >= min) && (max === undefined || n <= max);
    }
    case 'numeric': {
      const n = num(arg('value'));
      if (n === undefined) return false;
      const min = num(a.min);
      const max = num(a.max);
      return (min === undefined || n >= min) && (max === undefined || n <= max);
    }
    case 'email':
      return /^[^\s@]{1,64}@[^\s@]{1,255}\.[^\s@]{2,}$/.test(text(arg('value')));
    case 'and':
      return Array.isArray(a.values) && a.values.every((x) => resolveValue(x, ctx, depth + 1) === true);
    case 'or':
      return Array.isArray(a.values) && a.values.some((x) => resolveValue(x, ctx, depth + 1) === true);
    case 'not':
      return arg('value') !== true;
    case 'formatString':
      return interpolate(text(arg('value')).slice(0, MAX_STRING), ctx);
    case 'formatNumber': {
      const n = num(arg('value'));
      if (n === undefined) return undefined;
      const d = num(arg('decimals'));
      return n.toLocaleString('en-GB', {
        ...(d !== undefined && {
          minimumFractionDigits: Math.min(20, Math.max(0, d)),
          maximumFractionDigits: Math.min(20, Math.max(0, d)),
        }),
        useGrouping: arg('grouping') !== false,
      });
    }
    case 'formatCurrency': {
      const n = num(arg('value'));
      const cur = text(arg('currency')).toUpperCase();
      if (n === undefined || !/^[A-Z]{3}$/.test(cur)) return undefined;
      const d = num(arg('decimals'));
      try {
        return n.toLocaleString('en-GB', {
          style: 'currency',
          currency: cur,
          ...(d !== undefined && {
            minimumFractionDigits: Math.min(20, Math.max(0, d)),
            maximumFractionDigits: Math.min(20, Math.max(0, d)),
          }),
          useGrouping: arg('grouping') !== false,
        });
      } catch {
        return undefined;
      }
    }
    case 'formatDate':
      return formatDate(arg('value'), text(arg('format')));
    case 'pluralize': {
      const n = num(arg('value'));
      if (n === undefined) return undefined;
      const cat = new Intl.PluralRules('en-GB').select(n);
      const pick = (k: string) => (a[k] === undefined ? undefined : text(arg(k)));
      return (n === 0 ? pick('zero') : undefined) ?? pick(cat) ?? pick('other');
    }
    default:
      // `regex` (needs a safe engine), `openUrl` (an action) and anything unknown are not values.
      return undefined;
  }
}

/** The value a property holds: a literal, a binding read from the data model, or a function's result. */
export function resolveValue(v: unknown, ctx: ValueCtx, depth = 0): unknown {
  if (depth > MAX_DEPTH) return undefined;
  if (isBinding(v)) return ctx.read(absolutePath(v['@path'], ctx.scope ?? ''));
  if (isCall(v)) return call(v, ctx, depth);
  return v;
}

/** Text, as a person reads it: a string or number or boolean; anything else is empty. Long input is cut. */
export function resolveText(v: unknown, ctx: ValueCtx): string {
  return text(resolveValue(v, ctx)).slice(0, MAX_STRING);
}

/** The messages of the checks on a component that fail now (an empty list: it is valid). `regex` is not run, so it never fails. */
export function failedChecks(checks: unknown, ctx: ValueCtx): string[] {
  if (!Array.isArray(checks)) return [];
  const out: string[] = [];
  for (const c of checks.slice(0, 20)) {
    const rule = c as { condition?: unknown; message?: unknown };
    const ok = resolveValue(rule.condition, ctx);
    if (ok === false)
      out.push(typeof rule.message === 'string' && rule.message ? rule.message : 'This is not valid.');
  }
  return out;
}
