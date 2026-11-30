/**
 * ------------------------------------------------------------------
 *  Title    |  Theme resolution
 *  Ref      |  DX3 · ST1 §13 (ST1e)
 *  ID       |  aperture
 * ------------------------------------------------------------------
 *  Purpose  |  Which theme is on screen, decided before first paint
 *           |  and kept right afterwards. One theme all day, or the
 *           |  Day theme and the Night theme on a schedule (set times,
 *           |  the sun, or the system). data-theme is the world (dark =
 *           |  Night, light = Day); data-look is the theme inside it
 *           |  (lime, basalt, and six more that load on demand:
 *           |  looks.ts); data-fid is the fidelity
 *           |  (performance, balanced, beautiful; FG1 picks it).
 *  How      |  The Cockpit keeps a WorldPlan under WORLD_KEY (what the
 *           |  choice comes to: the mode, the times, the two themes).
 *           |  BOOT_SCRIPT is inlined into index.html <head> and reads
 *           |  it, so there is never a flash of the wrong ground, and
 *           |  replays the last applied look (prefs.ts) and, inside a
 *           |  handover, the surfaces the light cycle had reached
 *           |  (LIGHT_KEY). sideOf() is the same rule in TypeScript, and
 *           |  a test runs both. showWorld() swaps the world, with a
 *           |  colour fade only when asked: a handover never fades,
 *           |  because the middle of a fade is the one place no ink is
 *           |  readable. A theme that is not in the entry is put on
 *           |  the page first (looks.ts: ensureLook), then named here;
 *           |  at start its cached text is added by BOOT_SCRIPT.
 *  Note     |  The old one-word choice (system, dark, light) is kept
 *           |  as ThemeChoice for the desktop window's first paint and
 *           |  for a stored THEME_KEY from before ST1e, which the boot
 *           |  script still reads when there is no plan yet.
 * ------------------------------------------------------------------
 */

import { LOOK_CACHE_KEY } from './looks';
import { LOOK_KEY } from './prefs';

export type ThemeChoice = 'system' | 'dark' | 'light';
export type World = 'dark' | 'light';
export type Fidelity = 'performance' | 'balanced' | 'beautiful';
/** The look each world wears until a person picks another (TT1). */
export const DEFAULT_LOOK: Record<World, string> = { light: 'lime', dark: 'basalt' };
/**
 * What the first paint wears when nothing was picked yet. Balanced, unless the machine is plainly weak
 * (BOOT_SCRIPT runs the same rule from what the browser says before any script of ours has loaded).
 */
export const DEFAULT_FIDELITY: Fidelity = 'balanced';
/** The fidelity last settled on ({ v: 1, fid }), replayed before first paint so the page never draws one mode and then another. */
export const FIDELITY_KEY = 'nvx.ancile.fid';
/** The one-word choice from before ST1e. Read at boot when there is no plan yet. */
export const THEME_KEY = 'nvx.ancile.theme';
/** The edition last seen ('pro' | 'free'), replayed before first paint so Pro never flashes in. */
export const EDITION_KEY = 'nvx.ancile.edition';
/** The WorldPlan, for the first paint. */
export const WORLD_KEY = 'nvx.ancile.world';
/** The surfaces the light cycle last applied inside a handover, replayed on a reload. */
export const LIGHT_KEY = 'nvx.ancile.light';

/** What the choice comes to, in the few numbers the first paint needs. */
export interface WorldPlan {
  v: 1;
  /** 'two' is Day and night; 'day' and 'night' are one theme all day. */
  mode: 'two' | 'day' | 'night';
  by: 'system' | 'times' | 'sun';
  /** Where Day starts and ends, in minutes after midnight, local. For the sun: today's sunrise and sunset. */
  from: number;
  to: number;
  /** The Day theme and the Night theme (data-look). */
  day: string;
  night: string;
}

export const DEFAULT_PLAN: WorldPlan = {
  v: 1,
  mode: 'two',
  by: 'system',
  from: 420,
  to: 1110,
  day: DEFAULT_LOOK.light,
  night: DEFAULT_LOOK.dark,
};

/** Day (light) or Night (dark) at a minute of the local day. The same rule BOOT_SCRIPT runs. */
export function sideOf(plan: WorldPlan, minute: number, systemLight: boolean): World {
  if (plan.mode === 'day') return 'light';
  if (plan.mode === 'night') return 'dark';
  if (plan.by === 'system') return systemLight ? 'light' : 'dark';
  const day =
    plan.from <= plan.to ? minute >= plan.from && minute < plan.to : minute >= plan.from || minute < plan.to;
  return day ? 'light' : 'dark';
}

/** The theme a world wears under this plan. */
export const lookIn = (plan: WorldPlan, world: World): string => (world === 'light' ? plan.day : plan.night);

/** Inline in <head>. Kept tiny and dependency-free on purpose. */
export const BOOT_SCRIPT = `(function(){var r=document.documentElement;try{var d,k,p=null;try{p=JSON.parse(localStorage.getItem('${WORLD_KEY}')||'null')}catch(e){}if(p&&p.v===1){var m=new Date();m=m.getHours()*60+m.getMinutes();d=p.mode==='day'?'light':p.mode==='night'?'dark':p.by==='system'?(matchMedia('(prefers-color-scheme: light)').matches?'light':'dark'):(p.from<=p.to?m>=p.from&&m<p.to:m>=p.from||m<p.to)?'light':'dark';k=d==='light'?p.day:p.night}else{var c=localStorage.getItem('${THEME_KEY}')||'system';d=c==='system'?(matchMedia('(prefers-color-scheme: light)').matches?'light':'dark'):c}r.dataset.theme=d;r.dataset.look=k||(d==='light'?'lime':'basalt');var f=null;try{var z=JSON.parse(localStorage.getItem('${FIDELITY_KEY}')||'null');if(z&&z.v===1&&(z.fid==='performance'||z.fid==='balanced'||z.fid==='beautiful'))f=z.fid}catch(e){}if(!f){var n=navigator;f=(n.deviceMemory||8)<=2||(n.hardwareConcurrency||4)<=2?'performance':'balanced'}r.dataset.fid=f;if(localStorage.getItem('${EDITION_KEY}')==='pro')r.dataset.edition='pro';var l=JSON.parse(localStorage.getItem('${LOOK_KEY}')||'null');if(l){for(var a in l.attrs)r.dataset[a]=l.attrs[a];for(var v in l.vars)r.style.setProperty(v,l.vars[v])}r.dataset.fx=f==='performance'?'lite':'full';var h=JSON.parse(localStorage.getItem('${LIGHT_KEY}')||'null');if(h&&h.side===d&&Date.now()-h.at<900000)for(var u in h.vars)r.style.setProperty(u,h.vars[u])}catch(e){r.dataset.theme=r.dataset.theme||'dark'}try{var q=JSON.parse(localStorage.getItem('${LOOK_CACHE_KEY}')||'null'),n=r.dataset.look;if(q&&n&&q[n]){var t=document.createElement('style');t.setAttribute('data-look-css',n);t.textContent=q[n];document.head.appendChild(t)}}catch(e){}})();`;

export function getThemeChoice(): ThemeChoice {
  try {
    return (localStorage.getItem(THEME_KEY) as ThemeChoice | null) ?? 'system';
  } catch {
    return 'system';
  }
}

/** Whether the system asks for the light world. */
export const systemIsLight = (): boolean => window.matchMedia('(prefers-color-scheme: light)').matches;

/**
 * Put a world on screen. `fadeMs` is how long colours cross-fade (a person changing the choice, or the
 * system changing); 0 is a swap in one frame, which is how a scheduled change always goes. The fade is
 * colour only and never movement, so it plays with reduced motion too, shorter (prefs.css caps
 * --d-theme there).
 */
export function showWorld(world: World, look: string = DEFAULT_LOOK[world], fadeMs = 0): void {
  const root = document.documentElement;
  if (fadeMs > 0) {
    root.setAttribute('data-theme-switching', '');
    window.setTimeout(() => root.removeAttribute('data-theme-switching'), fadeMs);
  }
  if (root.dataset.theme !== world) root.dataset.theme = world;
  if (root.dataset.look !== look) root.dataset.look = look;
}

/** How long a colour fade between worlds lasts: a quiet one when motion is reduced. */
export const fadeMsFor = (motion: string | undefined): number => (motion === 'reduced' ? 140 : 520);

/**
 * The old call: set the world from one word. Kept for the title bar toggle's first form and for tests;
 * the Cockpit now goes through the plan (the world, the schedule and the themes).
 */
export function setTheme(choice: ThemeChoice): void {
  const world: World = choice === 'system' ? (systemIsLight() ? 'light' : 'dark') : choice;
  showWorld(world, DEFAULT_LOOK[world], fadeMsFor(document.documentElement.dataset.motion));
}
