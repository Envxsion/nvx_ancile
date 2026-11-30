/**
 * ------------------------------------------------------------------
 *  Title    |  Runtime
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The quiet machinery under every screen: preferences on
 *           |  the document, the theme, the frame-time governor, a
 *           |  person's own keys and CSS, and the global commands
 *           |  that belong to no single screen (zoom, focus mode,
 *           |  back and forward, settings, a new thread).
 *  How      |  Effects only; renders the grain layer and nothing else.
 * ------------------------------------------------------------------
 */

import { useNavigate, useRouter } from '@tanstack/react-router';
import { useEffect } from 'react';
import { browserSafeOn, detectBrowser, movedKeys } from '../keys/browser';
import { useBinding } from '../keys/dispatch';
import { setBrowserSafe, setOverrides } from '../keys/registry';
import { api } from '../lib/api';
import { isDesktop } from '../lib/runtime';
import { startTelemetry } from '../lib/telemetry';
import { startWorld, themeWord } from '../light/world';
import { autoMode, MODE_LABEL, startFidelity, stepDown } from '../runtime/fidelity';
import { safeLight, safeUi } from '../settings/safeLoader';
import { startSettingsSync } from '../settings/sync';
import { useNotify } from '../state/notify';
import { startFrameGovernor, startPrefs, usePrefs } from '../state/prefs';
import { useUi } from '../state/ui';
import { useProtected } from './protected';
import { applyUserCss, safeCssTrial, safeMode } from './userCss';

const ZOOM_STEPS = [0.8, 0.85, 0.9, 0.95, 1, 1.05, 1.1, 1.15, 1.2, 1.3, 1.4];

export function Runtime() {
  const navigate = useNavigate();
  const router = useRouter();
  const theme = themeWord({ world: usePrefs((s) => s.prefs.appearance.world) });
  const overrides = usePrefs((s) => s.prefs.keyboard.overrides);
  const css = usePrefs((s) => s.prefs.advanced.css);
  const cssConsent = usePrefs((s) => s.cssConsent);
  const suspended = useProtected((s) => s.open > 0);
  const grain = usePrefs((s) => s.prefs.appearance.grain);

  useEffect(() => startPrefs(), []);
  useEffect(() => startSettingsSync(), []);
  // Safe mode (ST1c): the trial layer and the extensions off load only when it is on.
  useEffect(() => {
    if (safeMode()) void safeUi().then((m) => m.startSafe());
    else {
      const t = setTimeout(() => void safeLight().then((m) => m.stampGoodStart()), 30_000);
      return () => clearTimeout(t);
    }
  }, []);
  useEffect(() => startTelemetry(), []);
  // The desktop paints its window from the saved theme before anything loads (D7).
  useEffect(() => {
    if (!isDesktop()) return;
    let last = '';
    return useUi.subscribe((s) => {
      if (s.theme === last) return;
      last = s.theme;
      void api.put('/system/desktop/theme', { theme: s.theme }).catch(() => {});
    });
  }, []);
  useEffect(() => startFrameGovernor(), []);
  // What is in hand and where (UR1): input, device class, display setup, on <html> for the target tokens. It loads
  // after the first paint, outside the first download; until it starts, the tokens read a touch screen from CSS.
  useEffect(() => {
    let stop: (() => void) | undefined;
    let gone = false;
    void import('../runtime/context').then((m) => {
      if (!gone) stop = m.startContext();
    });
    return () => {
      gone = true;
      stop?.();
    };
  }, []);
  // Read the machine once, and again on power or display changes (runtime/fidelity.ts).
  useEffect(() => startFidelity(), []);
  // The governor eased effects down: say so once in plain words, never again this session.
  useEffect(() => {
    let told = false;
    return usePrefs.subscribe((s, before) => {
      if (told || s.eased <= before.eased || s.prefs.advanced.performance !== 'auto') return;
      told = true;
      useNotify.getState().notify({
        level: 'info',
        title: `Effects eased to ${MODE_LABEL[stepDown(autoMode(), s.eased)]}`,
        body: 'Frames were dropping. The layout is the same, and they come back when there is room.',
      });
    });
  }, []);
  useEffect(() => setOverrides(overrides), [overrides]);
  const browserSafe = usePrefs((s) => s.prefs.keyboard.browserSafe);
  useEffect(
    () => setBrowserSafe(movedKeys(browserSafeOn(browserSafe, detectBrowser()), detectBrowser())),
    [browserSafe],
  );

  // The world, the schedule and the themes drive the document (light/world.ts); the titlebar toggle writes them.
  useEffect(() => startWorld(), []);
  useEffect(() => {
    if (useUi.getState().theme !== theme) useUi.setState({ theme });
  }, [theme]);

  // A person's own CSS, last in the cascade, once confirmed on this device.
  // ?safe=1 starts without it; it is off while a permission request is open.
  useEffect(() => {
    applyUserCss({ css, consent: cssConsent, safe: safeMode() && !safeCssTrial(), suspended });
  }, [css, cssConsent, suspended]);

  const zoom = (dir: 1 | -1 | 0) => {
    const cur = usePrefs.getState().prefs.appearance.zoom;
    const i = ZOOM_STEPS.findIndex((z) => z >= cur - 0.001);
    const next =
      dir === 0 ? 1 : (ZOOM_STEPS[Math.min(ZOOM_STEPS.length - 1, Math.max(0, (i < 0 ? 4 : i) + dir))] ?? 1);
    usePrefs.getState().set('appearance', { zoom: next }, { via: 'keys' });
  };
  useBinding('zoom.in', () => zoom(1));
  useBinding('zoom.out', () => zoom(-1));
  useBinding('zoom.reset', () => zoom(0));
  useBinding('view.focus', () => useUi.getState().toggleFocus());
  useBinding('history.back', () => router.history.back());
  useBinding('history.forward', () => router.history.forward());
  useBinding('settings.open', () => navigate({ to: '/settings/$group', params: { group: 'look' } }));
  useBinding('go.settings', () => navigate({ to: '/settings/$group', params: { group: 'look' } }));
  useBinding('thread.quick', () => navigate({ to: '/' }));

  return grain ? <div className="grain" aria-hidden="true" /> : null;
}
