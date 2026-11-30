/**
 * ------------------------------------------------------------------
 *  Title    |  Keystone tool: timers and reminders
 *  Ref      |  K2a · K2a §3
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  "timer 5 min", "15 minutes", "remind me to check the
 *           |  build in 20 min": Enter starts a timer on this computer,
 *           |  and a notice says when it is up. "stop timer" lists the
 *           |  ones running, each with Stop.
 *  How      |  One setTimeout per timer, held in this window (the tools
 *           |  chunk stays loaded once a timer starts). The notice goes
 *           |  through notify(), so it takes its turn with the attention
 *           |  arbiter like any other notice.
 *  Note     |  A timer is lost when NVX Ancile closes; the preview says
 *           |  so. An automation cannot run once at a time yet, so a
 *           |  reminder is a timer: `TODO(phase-5): K4 part 3` (a
 *           |  one-off automation, which needs a one-shot schedule in
 *           |  Core's scheduler).
 * ------------------------------------------------------------------
 */

import { notify } from '../../state/notify';
import type { ToolAnswer } from './types';

export interface Timer {
  id: number;
  label: string | null;
  ms: number;
  endsAt: number;
}

let timers: Timer[] = [];
const handles = new Map<number, ReturnType<typeof setTimeout>>();
let seq = 0;
const listeners = new Set<() => void>();
const changed = () => {
  for (const l of [...listeners]) l();
};

export const runningTimers = (): readonly Timer[] => timers;
export function onTimers(fn: () => void): () => void {
  listeners.add(fn);
  return () => void listeners.delete(fn);
}

/** "20 minutes", "1 hour 30 minutes", "45 seconds". */
export function durationWords(ms: number): string {
  const s = Math.round(ms / 1000);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const part = (n: number, w: string) => (n ? `${n} ${w}${n === 1 ? '' : 's'}` : '');
  return [part(h, 'hour'), part(m, 'minute'), part(sec, 'second')].filter(Boolean).join(' ') || '0 seconds';
}

export function startTimer(ms: number, label: string | null, now = Date.now()): Timer {
  const t: Timer = { id: ++seq, label, ms, endsAt: now + ms };
  timers = [...timers, t];
  handles.set(
    t.id,
    setTimeout(() => {
      handles.delete(t.id);
      timers = timers.filter((x) => x.id !== t.id);
      changed();
      notify({
        level: 'info',
        title: label ? `Reminder: ${label}` : 'Timer done',
        body: `${durationWords(ms)} ${ms === 1000 ? 'is' : 'are'} up.`,
      });
    }, ms),
  );
  changed();
  return t;
}

export function stopTimer(id: number): void {
  const h = handles.get(id);
  if (h) clearTimeout(h);
  handles.delete(id);
  timers = timers.filter((x) => x.id !== id);
  changed();
}

const UNIT_MS: Readonly<Record<string, number>> = {
  s: 1000,
  sec: 1000,
  secs: 1000,
  second: 1000,
  seconds: 1000,
  m: 60_000,
  min: 60_000,
  mins: 60_000,
  minute: 60_000,
  minutes: 60_000,
  h: 3_600_000,
  hr: 3_600_000,
  hrs: 3_600_000,
  hour: 3_600_000,
  hours: 3_600_000,
};

/** "1h 30m", "90 seconds", "an hour", "half an hour" in milliseconds, or null. */
export function readDuration(raw: string): number | null {
  const t = raw.trim().toLowerCase();
  if (/^half an hour$/.test(t)) return 1_800_000;
  if (/^(an|a|one) hour$/.test(t)) return 3_600_000;
  if (/^(a|one) minute$/.test(t)) return 60_000;
  const re = /(\d+(?:\.\d+)?)\s*(seconds?|secs?|s|minutes?|mins?|m|hours?|hrs?|h)\b/g;
  let total = 0;
  let _used = '';
  for (const m of t.matchAll(re)) {
    total += Number(m[1]) * (UNIT_MS[m[2] as string] ?? 0);
    _used += m[0];
  }
  if (!total) return null;
  // Every word must be part of the duration ("and" between parts is fine).
  if (
    t
      .replace(re, '')
      .replace(/\band\b|,/g, '')
      .trim()
  )
    return null;
  return total;
}

export const TIMER_MAX_MS = 24 * 3_600_000;

export function timer(query: string): ToolAnswer | null {
  const q = query.trim().replace(/[.?!]$/, '');
  if (/^(stop|cancel|clear)( the| my| all)? timers?$/i.test(q) || /^timers$/i.test(q)) {
    if (!timers.length)
      return { tool: 'timer', title: 'No timers are running', detail: 'Start one with “timer 10 min”.' };
    return null; // the bar lists each running timer with Stop
  }
  let ms: number | null = null;
  let label: string | null = null;
  const remindThen = /^remind me (?:to |about )?(.+?) in (.+)$/i.exec(q);
  const remindFirst = /^remind me in (.+?) (?:to |about )(.+)$/i.exec(q);
  const timerFor = /^(?:set (?:a )?)?timer(?: for)? (.+)$/i.exec(q);
  const timerAfter = /^(.+?) timer$/i.exec(q);
  if (remindThen) {
    label = (remindThen[1] as string).trim();
    ms = readDuration(remindThen[2] as string);
  } else if (remindFirst) {
    ms = readDuration(remindFirst[1] as string);
    label = (remindFirst[2] as string).trim();
  } else if (timerFor) ms = readDuration(timerFor[1] as string);
  else if (timerAfter) ms = readDuration(timerAfter[1] as string);
  else if (/^\d/.test(q)) ms = readDuration(q);
  if (!ms) return null;
  if (ms > TIMER_MAX_MS)
    return {
      tool: 'timer',
      title: 'Timers go up to 24 hours',
      detail: 'For longer, make an automation in Settings.',
      problem: true,
    };
  const words = durationWords(ms);
  const run = () => void startTimer(ms as number, label);
  return {
    tool: 'timer',
    title: label ? `Remind me to ${label} in ${words}` : `Start a ${words} timer`,
    detail: 'On this computer: closing NVX Ancile stops it.',
    action: { label: 'Start', run },
  };
}

/** Tests. */
export function resetTimers(): void {
  for (const h of handles.values()) clearTimeout(h);
  handles.clear();
  timers = [];
  changed();
}
