/**
 * ------------------------------------------------------------------
 *  Title    |  Wake now, and waking your own machines
 *  Ref      |  roadmap CM3, CM2 · DESIGN.md §7.3
 *  ID       |  contracts
 * ------------------------------------------------------------------
 *  Purpose  |  What the Cockpit and Core say to each other about a
 *           |  sleeping node: the "Wake now" line a thread shows, the
 *           |  click that wakes it, and a machine's wake settings.
 *  How      |  GET /compute/wake?thread=&model= gives one line per
 *           |  sleeping node the thread's models run on. Every number
 *           |  comes from the node itself (its own past starts, its
 *           |  rate, its idle rule) and is null when it is not known,
 *           |  so a guess is never shown as a fact.
 *           |  POST /compute/nodes/:id/wake starts it, once, on a click;
 *           |  near the cost cap it needs near_cap_ok.
 *           |  GET/PUT /compute/nodes/:id/wake-settings: the MAC address
 *           |  and the stop command; the SSH key goes to the secret
 *           |  store and is never sent back.
 * ------------------------------------------------------------------
 */

import { z } from 'zod';
import { WakeSettings, WakeSsh } from './controller';

/** Spent this month at or above this share of the cap, counting the wake: "near the cap". */
export const NEAR_CAP_SHARE = 0.8;

export const WakeLine = z.object({
  node_id: z.string(),
  name: z.string(),
  /** A machine on your network (free; allowed in a private notebook). */
  local: z.boolean(),
  /** asleep: Wake now. waking: started, not up yet. failed: the last wake did not happen. */
  state: z.enum(['asleep', 'waking', 'failed']),
  /** False for a machine on your network with no MAC address: it can only be turned on by hand. */
  can_wake: z.boolean(),
  /** The middle of this node's own last confirmed starts, in seconds; null when it never started here. */
  start_s: z.number().nonnegative().nullable(),
  hourly_rate: z.number().nonnegative(),
  /** The idle rule that will stop it; null when none covers it. */
  idle_minutes: z.number().int().positive().nullable(),
  /** Cost from the click until the idle rule stops it; null when the start time or the idle rule is not known. */
  estimate_usd: z.number().nonnegative().nullable(),
  /** How long the idle rule leaves it alone after the click, until the first message. */
  grace_minutes: z.number().int().nonnegative(),
  /** The monthly GPU cap, when one is set. */
  cap: z
    .object({
      spent_usd: z.number().nonnegative(),
      cap_usd: z.number().positive(),
      /** Spent plus this wake reaches NEAR_CAP_SHARE of the cap: the button asks first. */
      near: z.boolean(),
      /** Already at or over the cap. */
      over: z.boolean(),
    })
    .nullable(),
  /** The last wake's failure in the node's own words (said after the wait). */
  failure: z.object({ title: z.string(), hint: z.string() }).nullable(),
  /** The start in flight, while waking. */
  operation_id: z.string().nullable(),
});
export type WakeLine = z.infer<typeof WakeLine>;

export const WakeLines = z.object({ items: z.array(WakeLine) });
export type WakeLines = z.infer<typeof WakeLines>;

export const WakeNowRequest = z
  .object({
    /** You saw "near the cap" and chose to wake it anyway. */
    near_cap_ok: z.boolean().optional(),
    /** The thread it was asked from: a private notebook may wake only a machine on your network. */
    thread_id: z.string().min(1).max(100).optional(),
  })
  .strict();

/** The settings form: the key is write-only (absent: keep the saved one; null: remove it). */
export const WakeSettingsBody = z
  .object({
    mac: z.string().trim().max(40).nullable(),
    broadcast: z.string().trim().max(40).nullable().optional(),
    ssh: WakeSsh.nullable().optional(),
    private_key: z.string().max(20_000).nullable().optional(),
  })
  .strict();
export type WakeSettingsBody = z.infer<typeof WakeSettingsBody>;

/** What the settings show: the Controller's view and whether a key is saved (never the key). */
export const WakeSettingsView = WakeSettings.extend({ key_saved: z.boolean() });
export type WakeSettingsView = z.infer<typeof WakeSettingsView>;

/** The middle of a node's own confirmed starts, in seconds (null when there are none). */
export function medianStartSeconds(
  ops: readonly { action: string; status: string; created_at: string; updated_at: string }[],
): number | null {
  const s = ops
    .filter((o) => o.action === 'start' && o.status === 'confirmed')
    .map((o) => (Date.parse(o.updated_at) - Date.parse(o.created_at)) / 1000)
    .filter((x) => Number.isFinite(x) && x >= 0)
    .sort((a, b) => a - b);
  if (s.length === 0) return null;
  const mid = Math.floor(s.length / 2);
  return Math.round(s.length % 2 ? (s[mid] as number) : ((s[mid - 1] as number) + (s[mid] as number)) / 2);
}

/**
 * From the click to the idle stop, with no message sent: the start and then
 * the idle minutes, or the grace from the click if that ends later.
 */
export function wakeEstimateUsd(
  rate: number,
  startS: number | null,
  idleMinutes: number | null,
  graceMinutes: number,
): number | null {
  if (rate === 0) return 0;
  if (startS === null || idleMinutes === null) return null;
  const hours = Math.max(startS + idleMinutes * 60, graceMinutes * 60) / 3600;
  return Math.round(rate * hours * 100) / 100;
}
