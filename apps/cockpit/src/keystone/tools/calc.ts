/**
 * ------------------------------------------------------------------
 *  Title    |  Keystone tool: the calculator
 *  Ref      |  K2a · K2a §3
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  "2+2", "(3 + 4) * 2", "2^10", "15% of 80", "sqrt(2)",
 *           |  "80 + 15%" answered in place.
 *  How      |  A small recursive-descent parser over numbers, + - * /
 *           |  (x and × too), ^ for powers, %, brackets, pi and e, and
 *           |  a few functions. Nothing is evaluated as code. It only
 *           |  answers when there is something to work out: a number
 *           |  on its own is a search.
 * ------------------------------------------------------------------
 */

import { formatNumber, type ToolAnswer } from './types';

const FUNCS: Readonly<Record<string, (x: number) => number>> = {
  sqrt: Math.sqrt,
  abs: Math.abs,
  round: Math.round,
  floor: Math.floor,
  ceil: Math.ceil,
  log: Math.log10,
  ln: Math.log,
  sin: Math.sin,
  cos: Math.cos,
  tan: Math.tan,
  exp: Math.exp,
};
const CONSTS: Readonly<Record<string, number>> = { pi: Math.PI, e: Math.E };

type Tok = { t: 'num'; v: number } | { t: 'op'; v: string } | { t: 'id'; v: string };

function lex(src: string): Tok[] | null {
  const out: Tok[] = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i] as string;
    if (c === ' ') {
      i++;
      continue;
    }
    const num = /^(\d+(?:,\d{3})*(?:\.\d+)?|\.\d+)(e[+-]?\d+)?/i.exec(src.slice(i));
    if (num) {
      out.push({ t: 'num', v: Number(num[0].replace(/,/g, '')) });
      i += num[0].length;
      continue;
    }
    const id = /^[a-z]+/i.exec(src.slice(i));
    if (id) {
      const w = id[0].toLowerCase();
      // "x" between numbers is a times sign; "of" after a percentage is too.
      if (w === 'x' || w === 'of') out.push({ t: 'op', v: '*' });
      else out.push({ t: 'id', v: w });
      i += id[0].length;
      continue;
    }
    if ('+-*/^%()×÷−'.includes(c)) {
      out.push({ t: 'op', v: c === '×' ? '*' : c === '÷' ? '/' : c === '−' ? '-' : c });
      i++;
      continue;
    }
    return null;
  }
  return out;
}

class Parser {
  private i = 0;
  constructor(private readonly toks: Tok[]) {}
  private peek(): Tok | undefined {
    return this.toks[this.i];
  }
  private isOp(v: string): boolean {
    const t = this.peek();
    return t?.t === 'op' && t.v === v;
  }
  done(): boolean {
    return this.i >= this.toks.length;
  }
  /** expr := term (('+' | '-') term)*, where "a + b%" is a plus b percent of a. */
  expr(): number {
    let v = this.term();
    while (this.isOp('+') || this.isOp('-')) {
      const op = (this.toks[this.i++] as Tok).v;
      const save = this.i;
      const r = this.term();
      const pct = this.toks[this.i - 1];
      const percentOfLeft = pct?.t === 'op' && pct.v === '%' && this.i - save === 2;
      const rhs = percentOfLeft ? v * r : r;
      v = op === '+' ? v + rhs : v - rhs;
    }
    return v;
  }
  term(): number {
    let v = this.power();
    while (this.isOp('*') || this.isOp('/')) {
      const op = (this.toks[this.i++] as Tok).v;
      const r = this.power();
      v = op === '*' ? v * r : v / r;
    }
    return v;
  }
  power(): number {
    const base = this.unary();
    if (this.isOp('^')) {
      this.i++;
      return base ** this.power();
    }
    return base;
  }
  unary(): number {
    if (this.isOp('-')) {
      this.i++;
      return -this.unary();
    }
    if (this.isOp('+')) {
      this.i++;
      return this.unary();
    }
    return this.postfix();
  }
  postfix(): number {
    let v = this.atom();
    while (this.isOp('%')) {
      this.i++;
      v /= 100;
    }
    return v;
  }
  atom(): number {
    const t = this.toks[this.i++];
    if (!t) throw new Error('end');
    if (t.t === 'num') return t.v;
    if (t.t === 'op' && t.v === '(') {
      const v = this.expr();
      if (!this.isOp(')')) throw new Error('bracket');
      this.i++;
      return v;
    }
    if (t.t === 'id') {
      const c = CONSTS[t.v];
      if (c !== undefined) return c;
      const f = FUNCS[t.v];
      if (f) {
        if (this.isOp('(')) {
          this.i++;
          const v = this.expr();
          if (!this.isOp(')')) throw new Error('bracket');
          this.i++;
          return f(v);
        }
        return f(this.unary());
      }
    }
    throw new Error('token');
  }
}

/** The value, or null when this is not a sum. */
export function evaluate(src: string): number | null {
  const text = src
    .trim()
    .replace(/^(=|what is|whats|what's|calculate|calc)\s*/i, '')
    .replace(/[=?]\s*$/, '');
  if (!text) return null;
  // A date ("2026-11-07") or a version ("0.2.0") is not a sum.
  if (/^\d{4}-\d{1,2}-\d{1,2}$/.test(text) || /^\d+\.\d+\.\d+/.test(text)) return null;
  const toks = lex(text);
  if (!toks || toks.length < 2) return null;
  // Something to work out: an operator, a function or a constant, and at least one number.
  const hasNum = toks.some((t) => t.t === 'num');
  const hasWork = toks.some((t) => (t.t === 'op' && t.v !== '(' && t.v !== ')') || t.t === 'id');
  if (!hasNum && !toks.some((t) => t.t === 'id' && t.v in CONSTS)) return null;
  if (!hasWork) return null;
  // A lone "-5" or "5%" is a search, not a sum.
  if (toks.length === 2 && toks[0]?.t === 'op' && toks[0].v === '-') return null;
  try {
    const p = new Parser(toks);
    const v = p.expr();
    return p.done() ? v : null;
  } catch {
    return null;
  }
}

export function calc(query: string): ToolAnswer | null {
  if (!/\d|pi\b/.test(query)) return null;
  const v = evaluate(query);
  if (v === null) return null;
  const shown = formatNumber(v);
  return {
    tool: 'calc',
    title: `= ${shown}`,
    detail: query.trim().replace(/\s*=\s*$/, ''),
    copy: Number.isFinite(v) ? String(Number(v.toPrecision(12))) : shown,
  };
}
