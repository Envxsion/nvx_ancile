/**
 * ------------------------------------------------------------------
 *  Title    |  The frame governor sleeps
 *  Ref      |  EF1 §1 (Rest: no timer more often than once a minute,
 *           |  GPU idle) · FG1 · docs/testing.md
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The governor watches frame times to turn blur and grain
 *           |  down when a screen drops frames. It used to ask for a
 *           |  frame 60 times a second for as long as the window was
 *           |  open, which kept the page awake at rest. It now asks
 *           |  for frames only while something moves, sleeps when
 *           |  nothing does, and wakes in the very event that starts
 *           |  something, so the first frame of an animation is
 *           |  watched too.
 *  How      |  A fake display (frames are stepped by hand) and a fake
 *           |  clock; the events are real DOM events on the document.
 * ------------------------------------------------------------------
 */
import { DEFAULT_PREFERENCES } from '@nvx/contracts/prefs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { autoMode, resolveMode, useFidelity } from '../src/runtime';
import { type FrameHost, GOVERNOR_GRACE_MS, startFrameGovernor, usePrefs } from '../src/state/prefs';

/** A display whose frames and clock move only when told to. */
function display() {
  let time = 1_000;
  let next = 1;
  const frames = new Map<number, FrameRequestCallback>();
  const state = { visible: true, animating: false, requested: 0 };
  const host: FrameHost = {
    now: () => time,
    requestFrame: (cb) => {
      state.requested++;
      const id = next++;
      frames.set(id, cb);
      return id;
    },
    cancelFrame: (id) => void frames.delete(id),
    visible: () => state.visible,
    animating: () => state.animating,
  };
  return {
    host,
    state,
    /** Frames waiting to run. */
    pending: () => frames.size,
    /** One frame, `ms` after the last. */
    frame(ms = 16.7) {
      time += ms;
      const due = [...frames.entries()];
      frames.clear();
      for (const [, cb] of due) cb(time);
    },
    /** Time passes with no frame (the page is asleep, or the clock moved on). */
    wait(ms: number) {
      time += ms;
    },
    /** Frames at 60 Hz until the governor stops asking for them, or `max` frames. */
    runUntilAsleep(max = 600) {
      let n = 0;
      while (frames.size && n < max) {
        this.frame();
        n++;
      }
      return n;
    },
  };
}

const events: (() => void)[] = [];
let stop: (() => void) | undefined;
const governor = (d: ReturnType<typeof display>) => {
  stop = startFrameGovernor(d.host);
  return stop;
};

beforeEach(() => {
  usePrefs.setState({
    prefs: { ...DEFAULT_PREFERENCES, advanced: { ...DEFAULT_PREFERENCES.advanced, performance: 'auto' } },
    eased: 0,
  });
});
afterEach(() => {
  stop?.();
  stop = undefined;
  for (const off of events.splice(0)) off();
  usePrefs.setState({ prefs: DEFAULT_PREFERENCES, eased: 0 });
});

const fire = (type: string, target: EventTarget = document.body) =>
  target.dispatchEvent(new Event(type, { bubbles: true }));

describe('a window with nothing moving', () => {
  it('asks for frames while it starts, then stops asking: nothing is left waiting', () => {
    const d = display();
    governor(d);
    expect(d.pending()).toBe(1); // watching from the start, so a slow start-up is seen
    const frames = d.runUntilAsleep();
    expect(frames).toBeGreaterThan(0);
    expect(frames).toBeLessThan(Math.ceil(GOVERNOR_GRACE_MS / 16.7) + 5);
    expect(d.pending()).toBe(0);
    // An hour goes by and not one more frame is asked for.
    const asked = d.state.requested;
    d.wait(3_600_000);
    expect(d.state.requested).toBe(asked);
    expect(d.pending()).toBe(0);
  });

  it('keeps watching for as long as something animates, and sleeps when it ends', () => {
    const d = display();
    d.state.animating = true;
    governor(d);
    for (let i = 0; i < 300; i++) d.frame();
    expect(d.pending()).toBe(1);
    d.state.animating = false;
    d.runUntilAsleep();
    expect(d.pending()).toBe(0);
  });
});

describe('waking', () => {
  const asleep = () => {
    const d = display();
    governor(d);
    d.runUntilAsleep();
    expect(d.pending()).toBe(0);
    return d;
  };

  it.each(['animationstart', 'transitionrun', 'pointerdown', 'pointermove', 'wheel', 'keydown'])(
    'wakes in the same event as a %s, so the first frame is watched',
    (type) => {
      const d = asleep();
      d.wait(5_000);
      fire(type);
      // Synchronously: not after a timer, not in a later task.
      expect(d.pending()).toBe(1);
    },
  );

  it('wakes on a scroll in any scroller', () => {
    const d = asleep();
    const scroller = document.createElement('div');
    document.body.append(scroller);
    scroller.dispatchEvent(new Event('scroll')); // scroll does not bubble: it is heard in the capture phase
    expect(d.pending()).toBe(1);
    scroller.remove();
  });

  it('wakes when the page changes under it (a screen drawing, an animation run by script)', async () => {
    const d = asleep();
    const el = document.createElement('div');
    document.body.append(el);
    await Promise.resolve();
    await Promise.resolve();
    expect(d.pending()).toBe(1);
    el.remove();
  });

  it('measures the first frame after waking as a normal one, not a pause of seconds', () => {
    const d = asleep();
    d.wait(30_000); // asleep for half a minute
    d.state.animating = true;
    fire('animationstart');
    d.frame(16.7);
    d.frame(16.7);
    // The long sleep was not counted as a slow frame: effects are still on.
    expect(usePrefs.getState().eased).toBe(0);
  });

  it('does not stack a second frame request when it is woken twice', () => {
    const d = asleep();
    fire('pointermove');
    fire('pointermove');
    fire('keydown');
    expect(d.pending()).toBe(1);
  });
});

describe('a window that is hidden, or not using the governor', () => {
  it('sleeps when hidden and wakes when shown', () => {
    const d = display();
    d.state.animating = true;
    governor(d);
    d.frame();
    expect(d.pending()).toBe(1);
    d.state.visible = false;
    fire('visibilitychange', document);
    expect(d.pending()).toBe(0);
    // Events in a hidden window do not start it again.
    fire('pointermove');
    expect(d.pending()).toBe(0);
    d.state.visible = true;
    fire('visibilitychange', document);
    expect(d.pending()).toBe(1);
  });

  it('asks for no frames at all unless Effects is on Auto', () => {
    usePrefs.setState({
      prefs: {
        ...DEFAULT_PREFERENCES,
        advanced: { ...DEFAULT_PREFERENCES.advanced, performance: 'beautiful' },
      },
    });
    const d = display();
    governor(d);
    expect(d.pending()).toBe(0);
    fire('animationstart');
    fire('pointermove');
    expect(d.pending()).toBe(0);
    // Back on Auto: it starts watching.
    usePrefs.setState({
      prefs: { ...DEFAULT_PREFERENCES, advanced: { ...DEFAULT_PREFERENCES.advanced, performance: 'auto' } },
    });
    expect(d.pending()).toBe(1);
  });

  it('lets go of everything when it is stopped', () => {
    const d = display();
    d.state.animating = true;
    const off = governor(d);
    off();
    stop = undefined;
    expect(d.pending()).toBe(0);
    fire('animationstart');
    expect(d.pending()).toBe(0);
  });
});

describe('what it is for: turning effects down when frames are slow', () => {
  it('turns them down after two seconds of slow frames, and up after a calm minute even if it slept', () => {
    const d = display();
    d.state.animating = true;
    governor(d);
    // 60 ms frames on a 60 Hz display: slow.
    for (let i = 0; i < 40; i++) d.frame(60);
    expect(usePrefs.getState().eased).toBe(1);

    // The window goes quiet and the governor sleeps with effects still down.
    d.state.animating = false;
    d.runUntilAsleep();
    expect(d.pending()).toBe(0);
    expect(usePrefs.getState().eased).toBe(1);

    // A minute and more later something starts: effects come back in that very event, before its first frame.
    d.wait(61_000);
    d.state.animating = true;
    fire('animationstart');
    expect(usePrefs.getState().eased).toBe(0);
    expect(d.pending()).toBe(1);
  });

  it('keeps them down when the last slow frame was less than a minute ago', () => {
    const d = display();
    d.state.animating = true;
    governor(d);
    for (let i = 0; i < 40; i++) d.frame(60);
    expect(usePrefs.getState().eased).toBe(1);
    d.state.animating = false;
    d.runUntilAsleep();
    d.wait(20_000);
    fire('keydown');
    expect(usePrefs.getState().eased).toBe(1);
  });
});

describe('FG1: it steps down one mode at a time inside Auto, and back up', () => {
  beforeEach(() => {
    useFidelity.setState({ auto: 'beautiful' });
  });
  afterEach(() => {
    useFidelity.setState({ auto: 'balanced' });
  });

  it('Beautiful to Balanced to Performance on slow frames, and no further', () => {
    const d = display();
    d.state.animating = true;
    governor(d);
    for (let i = 0; i < 40; i++) d.frame(60);
    expect(usePrefs.getState().eased).toBe(1);
    expect(resolveMode('auto', autoMode(), usePrefs.getState().eased)).toBe('balanced');
    for (let i = 0; i < 40; i++) d.frame(60);
    expect(usePrefs.getState().eased).toBe(2);
    expect(resolveMode('auto', autoMode(), usePrefs.getState().eased)).toBe('performance');
    for (let i = 0; i < 80; i++) d.frame(60);
    expect(usePrefs.getState().eased).toBe(2);
  });

  it('one step back up for every calm minute, even across a sleep', () => {
    const d = display();
    d.state.animating = true;
    governor(d);
    for (let i = 0; i < 80; i++) d.frame(60);
    expect(usePrefs.getState().eased).toBe(2);
    const sleepThenWake = () => {
      d.state.animating = false;
      d.runUntilAsleep();
      d.wait(61_000);
      d.state.animating = true;
      fire('animationstart');
    };
    sleepThenWake();
    expect(usePrefs.getState().eased).toBe(1);
    // Not another step in the same breath: each needs its own calm minute.
    fire('pointermove');
    expect(usePrefs.getState().eased).toBe(1);
    sleepThenWake();
    expect(usePrefs.getState().eased).toBe(0);
  });

  it('a fixed mode is never eased', () => {
    usePrefs.setState({
      prefs: {
        ...DEFAULT_PREFERENCES,
        advanced: { ...DEFAULT_PREFERENCES.advanced, performance: 'beautiful' },
      },
    });
    const d = display();
    d.state.animating = true;
    governor(d);
    for (let i = 0; i < 80; i++) d.frame(60);
    expect(usePrefs.getState().eased).toBe(0);
  });

  it('with Performance already picked there is nothing to ease', () => {
    useFidelity.setState({ auto: 'performance' });
    const d = display();
    d.state.animating = true;
    governor(d);
    for (let i = 0; i < 80; i++) d.frame(60);
    expect(usePrefs.getState().eased).toBe(0);
  });
});
