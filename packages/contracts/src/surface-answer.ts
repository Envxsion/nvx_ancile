/**
 * ------------------------------------------------------------------
 *  Title    |  Checking what a person sent back to a surface
 *  Ref      |  roadmap DI1, GU1 · spec DI3 §2.7, §8
 *  ID       |  contracts
 * ------------------------------------------------------------------
 *  Purpose  |  A reply is ids and values, never labels. This says
 *           |  whether a reply fits the surface it answers, so Core
 *           |  never hands a model a choice that was not offered, and
 *           |  the Cockpit can keep a button disabled until it fits.
 *  How      |  checkAnswer(call, answer) tests a choice's ids against
 *           |  its options, a form's values against its fields and
 *           |  their checks (the closed list: required, min, max,
 *           |  length, one_of, email, url), an action's id against its
 *           |  actions. It returns plain sentences. No model is called.
 * ------------------------------------------------------------------
 */

import type { CheckedSurface, FormField, SurfaceAnswer } from './surface';

export type AnswerCheck = { ok: true } | { ok: false; problems: string[] };

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const URL_ISH = /^https?:\/\/[^\s]+$/i;

export function fieldProblem(f: FormField, v: unknown): string | null {
  const c = f.checks ?? {};
  const empty = v === undefined || v === null || v === '' || (Array.isArray(v) && v.length === 0);
  if (empty) return c.required ? `${f.label}: needed.` : null;
  switch (f.type) {
    case 'number':
    case 'range': {
      if (typeof v !== 'number' || !Number.isFinite(v)) return `${f.label}: a number.`;
      if (c.min !== undefined && v < c.min) return `${f.label}: at least ${c.min}.`;
      if (c.max !== undefined && v > c.max) return `${f.label}: at most ${c.max}.`;
      return null;
    }
    case 'switch':
      return typeof v === 'boolean' ? null : `${f.label}: on or off.`;
    case 'one': {
      const ids = new Set((f.options ?? []).map((o) => o.id));
      return typeof v === 'string' && ids.has(v) ? null : `${f.label}: pick one of the options.`;
    }
    case 'many': {
      const ids = new Set((f.options ?? []).map((o) => o.id));
      return Array.isArray(v) && v.every((x) => typeof x === 'string' && ids.has(x))
        ? null
        : `${f.label}: pick from the options.`;
    }
    default: {
      if (typeof v !== 'string') return `${f.label}: text.`;
      if (c.length !== undefined && v.length > c.length) return `${f.label}: at most ${c.length} characters.`;
      if (c.one_of && !c.one_of.includes(v)) return `${f.label}: one of ${c.one_of.join(', ')}.`;
      if (c.email && !EMAIL.test(v)) return `${f.label}: an email address.`;
      if (c.url && !URL_ISH.test(v)) return `${f.label}: a web address starting http:// or https://.`;
      return null;
    }
  }
}

export function checkAnswer(call: CheckedSurface, a: SurfaceAnswer): AnswerCheck {
  const problems: string[] = [];
  switch (call.kind) {
    case 'choices': {
      const s = call.spec;
      const ids = new Set(s.options.map((o) => o.id));
      const picked = a.picked === undefined ? [] : Array.isArray(a.picked) ? a.picked : [a.picked];
      if (picked.some((p) => !ids.has(p))) problems.push('That option was not offered.');
      if (s.pick !== 'many' && picked.length > 1) problems.push('Pick one.');
      if (a.other !== undefined && !s.other) problems.push('This question does not take another answer.');
      if (picked.length === 0 && a.other === undefined) problems.push('Pick an option.');
      if (a.tune !== undefined && (!s.tune || a.tune < s.tune.min || a.tune > s.tune.max))
        problems.push('That value is outside the slider.');
      if (a.values !== undefined || a.acted !== undefined)
        problems.push('That is not an answer to a choice.');
      break;
    }
    case 'form': {
      const v = a.values ?? {};
      const known = new Set(call.spec.fields.map((f) => f.id));
      for (const k of Object.keys(v)) if (!known.has(k)) problems.push(`${k}: not a field of this form.`);
      for (const f of call.spec.fields) {
        const p = fieldProblem(f, v[f.id]);
        if (p) problems.push(p);
      }
      break;
    }
    case 'action':
      if (!call.spec.actions.some((x) => x.id === a.acted)) problems.push('That action was not offered.');
      break;
    default:
      problems.push('This surface takes no answer.');
  }
  return problems.length ? { ok: false, problems } : { ok: true };
}
