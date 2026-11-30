/**
 * ------------------------------------------------------------------
 *  Title    |  Gallery chrome
 *  Ref      |  LI1 (docs/testing.md, States gallery)
 *  ID       |  cockpit (dev server and gallery build only, never shipped)
 * ------------------------------------------------------------------
 *  Purpose  |  The page a person browses: stories and their states on
 *           |  the left; world, data set, dial profile and anchor on
 *           |  top; the state, drawn in its cells, in the middle.
 *  How      |  The location hash is the whole state:
 *           |    #/<story>/<state>?world=night&fid=beautiful&data=hard&profile=max&at=tl
 *           |  Changing any of it calls show() (harness.tsx), the same
 *           |  call the Playwright runner makes. `?bare=1` (before the
 *           |  hash) leaves the chrome out, so a check measures only
 *           |  the cells.
 *  Note     |  Window width is the browser window's. For exact window
 *           |  widths, resize it or use the runner.
 * ------------------------------------------------------------------
 */

import { useEffect, useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import {
  ANCHORS,
  type Anchor,
  DATA_SETS,
  type DataSet,
  FIDELITIES,
  type Fidelity,
  TILE_WIDTHS,
  WORLDS,
  type WorldId,
} from './dims';
import { type CellSpec, show } from './harness';
import { PROFILE_IDS } from './profiles';
import { allStories, isFault } from './registry';
import { isNa, type Step } from './types';

interface View {
  id: string | null;
  state: string | null;
  world: WorldId;
  fid: Fidelity;
  data: DataSet;
  profile: string;
  at: Anchor;
}

function parse(hash: string): View {
  const [path = '', query = ''] = hash.replace(/^#\/?/, '').split('?');
  const [id, state] = path.split('/');
  const q = new URLSearchParams(query);
  const world = (q.get('world') as WorldId | null) ?? 'night';
  const data = (q.get('data') as DataSet | null) ?? 'normal';
  return {
    id: id || null,
    state: state || null,
    world: WORLDS.some((w) => w.id === world) ? world : 'night',
    fid: (FIDELITIES as readonly string[]).includes(q.get('fid') ?? '')
      ? (q.get('fid') as Fidelity)
      : 'balanced',
    data: DATA_SETS.includes(data) ? data : 'normal',
    profile: q.get('profile') ?? 'default',
    at: (ANCHORS as readonly string[]).includes(q.get('at') ?? '') ? (q.get('at') as Anchor) : 'tl',
  };
}

const href = (v: Partial<View>, base: View) => {
  const m = { ...base, ...v };
  const q = new URLSearchParams({ world: m.world, fid: m.fid, data: m.data, profile: m.profile, at: m.at });
  return `#/${m.id ?? ''}/${m.state ?? ''}?${q}`;
};

/** The same steps the runner performs with real input, as events, for the Play button. */
async function play(steps: Step[]): Promise<void> {
  const cell = document.querySelector('[data-gallery-cell]');
  const pick = (target?: string, page?: boolean) =>
    (target ? (page ? document : cell)?.querySelector(target) : document.activeElement) as HTMLElement | null;
  for (const s of steps) {
    if (s.do === 'wait') {
      await new Promise((r) => setTimeout(r, s.ms));
      continue;
    }
    const el = pick('target' in s ? s.target : undefined, 'page' in s ? s.page : undefined);
    if (!el) continue;
    if (s.do === 'click' || s.do === 'dblclick' || s.do === 'hover' || s.do === 'hold') {
      const init = { bubbles: true, cancelable: true, button: 0, pointerType: 'mouse' };
      el.dispatchEvent(new PointerEvent('pointerover', init));
      el.dispatchEvent(new MouseEvent('mouseover', init));
      if (s.do === 'hover') continue;
      if (s.do === 'hold') {
        // Synthetic events cannot set :active, so the Play button only presses; the runner holds a real pointer.
        el.dispatchEvent(new PointerEvent('pointerdown', init));
        el.dispatchEvent(new MouseEvent('mousedown', init));
        continue;
      }
      if (s.do === 'click' && s.button === 'right') {
        const r = el.getBoundingClientRect();
        el.dispatchEvent(
          new MouseEvent('contextmenu', { ...init, button: 2, clientX: r.left + 8, clientY: r.top + 8 }),
        );
        continue;
      }
      el.dispatchEvent(new PointerEvent('pointerdown', init));
      el.dispatchEvent(new MouseEvent('mousedown', init));
      el.dispatchEvent(new PointerEvent('pointerup', init));
      el.dispatchEvent(new MouseEvent('mouseup', init));
      el.dispatchEvent(new MouseEvent('click', init));
    } else if (s.do === 'focus') el.focus();
    else if (s.do === 'type') {
      el.focus();
      const proto =
        el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      const set = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
      const cur = (el as HTMLInputElement).value ?? '';
      set?.call(el, cur + s.text);
      el.dispatchEvent(new Event('input', { bubbles: true }));
    } else if (s.do === 'press') {
      const init = { key: s.key, bubbles: true, cancelable: true };
      el.dispatchEvent(new KeyboardEvent('keydown', init));
      el.dispatchEvent(new KeyboardEvent('keyup', init));
    }
    await new Promise((r) => setTimeout(r, 60));
  }
}

function Chrome() {
  const [hash, setHash] = useState(location.hash);
  useEffect(() => {
    const on = () => setHash(location.hash);
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  const view = useMemo(() => parse(hash), [hash]);
  const stories = useMemo(() => allStories(), []);
  const [withFaults, setWithFaults] = useState(false);
  const story = stories.find((s) => s.id === view.id);
  const def = story && view.state ? story.states[view.state] : undefined;

  useEffect(() => {
    if (!story || !view.state || !def || isNa(def)) return;
    const stage = def.stage === true ? {} : def.stage;
    const cells: CellSpec[] = stage
      ? [{ kind: 'stage', at: view.at, width: stage.width ?? 320, fill: stage.fill ?? false }]
      : TILE_WIDTHS.map((w) => ({ kind: 'tile', w }));
    void show({
      id: story.id,
      state: view.state,
      data: view.data,
      world: view.world,
      fidelity: view.fid,
      profile: view.profile,
      cells,
      labels: true,
    });
  }, [story, def, view]);

  const go = (v: Partial<View>) => {
    location.hash = href(v, view);
  };

  return (
    <div className="g-chrome" data-gallery-chrome>
      <nav className="g-side" aria-label="Stories">
        <h1 className="g-title">States gallery</h1>
        <label className="g-check">
          <input type="checkbox" checked={withFaults} onChange={(e) => setWithFaults(e.target.checked)} />
          Show fault stories
        </label>
        {stories
          .filter((s) => withFaults || !isFault(s.id))
          .map((s) => (
            <details key={s.id} open={s.id === view.id}>
              <summary>{s.title}</summary>
              <ul>
                {Object.entries(s.states).map(([name, d]) => (
                  <li key={name}>
                    {isNa(d) ? (
                      <span className="g-na" title={d.na}>
                        {name}
                      </span>
                    ) : (
                      <a
                        href={href({ id: s.id, state: name }, view)}
                        aria-current={s.id === view.id && name === view.state ? 'page' : undefined}
                      >
                        {name}
                      </a>
                    )}
                  </li>
                ))}
              </ul>
            </details>
          ))}
      </nav>
      <div className="g-bar" role="toolbar" aria-label="Gallery options">
        <fieldset>
          <legend>World</legend>
          {WORLDS.map((w) => (
            <button
              key={w.id}
              type="button"
              aria-pressed={view.world === w.id}
              onClick={() => go({ world: w.id })}
            >
              {w.label}
            </button>
          ))}
        </fieldset>
        <fieldset>
          <legend>Fidelity</legend>
          {FIDELITIES.map((f) => (
            <button key={f} type="button" aria-pressed={view.fid === f} onClick={() => go({ fid: f })}>
              {f.charAt(0).toUpperCase() + f.slice(1)}
            </button>
          ))}
        </fieldset>
        <fieldset>
          <legend>Data</legend>
          {DATA_SETS.map((d) => (
            <button key={d} type="button" aria-pressed={view.data === d} onClick={() => go({ data: d })}>
              {d === 'hard' ? 'Hard' : 'Normal'}
            </button>
          ))}
        </fieldset>
        <label>
          Dials
          <select value={view.profile} onChange={(e) => go({ profile: e.target.value })}>
            {PROFILE_IDS.map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
          </select>
        </label>
        {def && !isNa(def) && def.stage ? (
          <label>
            Anchor
            <select value={view.at} onChange={(e) => go({ at: e.target.value as Anchor })}>
              {ANCHORS.map((a) => (
                <option key={a} value={a}>
                  {a}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        {def && !isNa(def) && def.play?.length ? (
          <button type="button" onClick={() => void play(def.play ?? [])}>
            Play
          </button>
        ) : null}
      </div>
    </div>
  );
}

export function mountChrome(el: HTMLElement): void {
  createRoot(el).render(<Chrome />);
}
