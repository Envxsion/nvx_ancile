/**
 * ------------------------------------------------------------------
 *  Title    |  What this window is using right now
 *  Ref      |  PX1 (lamps beside the clock) · DESIGN §13.14
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  One small place that says whether the microphone, the
 *           |  camera or the network is in use, so the status bar's
 *           |  lamps light from a fact and not from a guess.
 *  How      |  A feature that takes one of these calls begin(kind)
 *           |  and keeps the function it returns; calling that
 *           |  function (once) says it is done. Counts, not flags, so
 *           |  two users of the microphone do not switch each other
 *           |  off. Nothing is stored.
 *  Note     |  No feature takes the microphone or the camera yet
 *           |  (TODO(phase-5): voice and camera input call begin()).
 *           |  The network lamp also lights from a cloud model in use
 *           |  (shell/lampState.ts).
 * ------------------------------------------------------------------
 */

import { create } from 'zustand';

export const DEVICE_KINDS = ['microphone', 'camera', 'network'] as const;
export type DeviceKind = (typeof DEVICE_KINDS)[number];

interface DeviceUseState {
  counts: Record<DeviceKind, number>;
  begin: (kind: DeviceKind) => () => void;
}

export const useDeviceUse = create<DeviceUseState>((set) => ({
  counts: { microphone: 0, camera: 0, network: 0 },
  begin: (kind) => {
    set((s) => ({ counts: { ...s.counts, [kind]: s.counts[kind] + 1 } }));
    let done = false;
    return () => {
      if (done) return;
      done = true;
      set((s) => ({ counts: { ...s.counts, [kind]: Math.max(0, s.counts[kind] - 1) } }));
    };
  },
}));

/** Say a device is in use until the returned function is called. */
export const beginDeviceUse = (kind: DeviceKind): (() => void) => useDeviceUse.getState().begin(kind);
