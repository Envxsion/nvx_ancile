/**
 * ------------------------------------------------------------------
 *  Title    |  The start, lit service by service (the gate)
 *  Ref      |  PX1 · DESIGN §13.14 · app/startingState.ts
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Decide whether the start screen is up, and keep it up
 *           |  only as long as a service is still coming online.
 *  How      |  Asks GET /system/health once, and again every 1.5 s only
 *           |  while a service is coming online in the first minute
 *           |  after the window opened; an all-lit start sets no timer.
 *           |  When a service is coming, the screen (a chunk of its
 *           |  own) is drawn over the app; the app keeps loading under
 *           |  it. When every service is lit it leaves after a short
 *           |  hold. If one failed, it stays dark with its reason until
 *           |  "Open NVX Ancile" is pressed. Once left, it does not
 *           |  come back until the window is opened again.
 *  Note     |  Silent on any failure to read health: the connection
 *           |  banner and the Health screen already say that Core is
 *           |  away, and a start screen that cannot load would only
 *           |  be another thing in the way.
 * ------------------------------------------------------------------
 */

import type { SystemHealth } from '@nvx/contracts';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { api } from '../lib/api';
import { lazyHost } from '../ui/lazyHost';
import { allLit, anyComing, HOLD_MS, rowsOf, START_WINDOW_MS, startingNow } from './startingState';

const StartingLights = lazyHost(() => import('./StartingLights'), 'StartingLights');

const OPENED = typeof performance === 'undefined' ? Date.now() : Date.now() - performance.now();
const since = () => Date.now() - OPENED;

export function StartingGate() {
  const [left, setLeft] = useState(false);
  const [shown, setShown] = useState(false);
  const q = useQuery({
    queryKey: ['starting', 'health'],
    queryFn: () => api.get<SystemHealth>('/system/health'),
    enabled: !left && since() < START_WINDOW_MS * 2,
    // Only while a service is coming online: a start where everything already answers sets no timer at all.
    refetchInterval: (query) => {
      const services = query.state.data?.services;
      return !left && services && since() < START_WINDOW_MS && anyComing(rowsOf(services)) ? 1500 : false;
    },
    retry: false,
    staleTime: 0,
    gcTime: 0,
    refetchOnWindowFocus: false,
  });
  const rows = q.data ? rowsOf(q.data.services) : null;
  const wanted = !!rows && !left && (shown || startingNow(rows, since()));

  // Once up it stays up until nothing is coming; then it leaves by itself (all lit) or on request (one dark).
  useEffect(() => {
    if (wanted) setShown(true);
  }, [wanted]);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    if (!shown || !rows || anyComing(rows) || !allLit(rows)) return;
    timer.current = setTimeout(() => setLeft(true), HOLD_MS);
    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
  }, [shown, rows]);

  if (!shown || left || !rows) return null;
  return <StartingLights rows={rows} onOpen={() => setLeft(true)} />;
}
