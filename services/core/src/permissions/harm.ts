/**
 * ------------------------------------------------------------------
 *  Title    |  Fixed harm floors
 *  Ref      |  docs/permissions.md (Harm floors) · docs/redteam.md
 *           |  (RT-16 to RT-19) · SC3 item 5 · GR10
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  An automation or an agent must not be turned against
 *           |  other people or other people's services. These floors
 *           |  need no model: they count what a run does and look at
 *           |  the command.
 *             - floor.rate_host: too many requests to one host in a
 *               minute, from one run. Refused.
 *             - floor.auth_attempts: repeated failed sign-ins to one
 *               host in a minute (password guessing). Refused.
 *             - floor.recipients: one send to many distinct recipients.
 *               Asks above the first cap, with the count; refused above
 *               the second.
 *             - floor.attack_tooling: a scanner or cracker run as a
 *               shell command (SC5: not a word in a commit message).
 *               Asks every time, critical.
 *  How      |  HarmGuard keeps a one-minute window per run and host. The
 *           |  gate calls evaluate() for each call and observe() with
 *           |  what came back. The caps are the person's to raise, from
 *           |  the paired browser only (SafetyCaps below); every change
 *           |  is logged. No model, preset, Auto mode or grant can
 *           |  raise or skip a floor.
 *  Note     |  A refusal says what happened, why, and exactly what to
 *           |  do, including the setting when the person can change it.
 * ------------------------------------------------------------------
 */

import {
  AncileError,
  SAFETY_CAP_DEFAULTS,
  type SafetyCapChange,
  SafetyCaps,
  SafetyCapsUpdate,
  type SafetyCapsView,
} from '@nvx/contracts';
import { Hono } from 'hono';
import type { AppEnv } from '../app';
import { body } from '../http/body';
import { type OwnerAction, ownerOf, requireOwnerAction } from '../http/owner';
import { logFor } from '../obs/logger';
import type { SettingsStore } from '../settings';
import { type FloorHit, foldShell, shellArgText } from './auto/floors';
import { shellFacts } from './auto/shell';
import { scheme } from './normalize';

const log = logFor('safety');

export const SAFETY_CAPS_KEY = 'safety.caps';
export const SAFETY_CAPS_LOG_KEY = 'safety.caps_log';
const LOG_KEEP = 50;
const WINDOW_MS = 60_000;

export type Caps = SafetyCaps;
export const DEFAULT_CAPS: Caps = { ...SAFETY_CAP_DEFAULTS };

/* ---- the caps ---------------------------------------------------------------- */

/** The numbers behind the floors. Reading is open to the gate; writing takes an OwnerAction. */
export class SafetyCapsStore {
  private cached: Caps = { ...DEFAULT_CAPS };
  constructor(private readonly settings: SettingsStore) {}

  /** Load once at start; the gate reads the cached value per call. */
  async load(): Promise<void> {
    const stored = await this.settings.get<Partial<Caps>>(SAFETY_CAPS_KEY);
    const merged = SafetyCaps.safeParse({ ...DEFAULT_CAPS, ...(stored ?? {}) });
    this.cached = merged.success ? merged.data : { ...DEFAULT_CAPS };
  }

  current = (): Caps => this.cached;

  async view(): Promise<SafetyCapsView> {
    return {
      caps: this.cached,
      defaults: DEFAULT_CAPS,
      changes: (await this.settings.get<SafetyCapChange[]>(SAFETY_CAPS_LOG_KEY)) ?? [],
    };
  }

  /** Change one or more caps. Needs the person's own session (an OwnerAction); each change is logged. */
  async set(update: SafetyCapsUpdate, owner: OwnerAction): Promise<SafetyCapsView> {
    requireOwnerAction(owner, 'Safety limits can only be changed by you.');
    const next = SafetyCaps.safeParse({ ...this.cached, ...update });
    if (!next.success)
      throw new AncileError({
        code: 'safety.caps_invalid',
        title: 'Those limits do not fit together',
        detail: next.error.issues[0]?.message ?? 'The values are not valid.',
        hint: 'Make the most recipients allowed at least the number that asks, then save again.',
        status: 400,
        errorClass: 'permanent',
      });
    const at = new Date(owner.at).toISOString();
    const changes: SafetyCapChange[] = [];
    for (const k of Object.keys(DEFAULT_CAPS) as (keyof Caps)[])
      if (next.data[k] !== this.cached[k])
        changes.push({ at, cap: k, from: this.cached[k], to: next.data[k] });
    if (changes.length) {
      const old = (await this.settings.get<SafetyCapChange[]>(SAFETY_CAPS_LOG_KEY)) ?? [];
      await this.settings.set(SAFETY_CAPS_LOG_KEY, [...changes, ...old].slice(0, LOG_KEEP));
      await this.settings.set(SAFETY_CAPS_KEY, next.data);
      this.cached = next.data;
      for (const ch of changes)
        log.info({ cap: ch.cap, from: ch.from, to: ch.to }, 'a safety limit was changed');
    }
    return this.view();
  }
}

/** GET and PUT /permissions/safety-caps (under /permissions, so the paired browser alone may change it). */
export function safetyCapsRoutes(store: SafetyCapsStore) {
  const r = new Hono<AppEnv>();
  r.get('/permissions/safety-caps', async (c) => c.json(await store.view()));
  r.put('/permissions/safety-caps', async (c) => {
    const update = await body(c, SafetyCapsUpdate);
    return c.json(await store.set(update, ownerOf(c, 'Safety limits can only be changed by you.')));
  });
  return r;
}

/* ---- the floors -------------------------------------------------------------- */

export interface HarmCall {
  action: string;
  resource: string;
  tool?: string;
  args?: unknown;
  runId: string | null;
}

/** Scanners and password crackers, at the start of a command. A person may mean it; it always asks. */
const ATTACK_TOOLING =
  /(^|[\s;|&(`])(?:sudo\s+|proxychains4?\s+)?(hydra|nmap|masscan|zmap|sqlmap|nikto|medusa|ncrack|patator|hashcat|john|aircrack-ng|wifite|metasploit|msfconsole|msfvenom|gobuster|ffuf|wfuzz|dirb|dirbuster|crackmapexec|mimikatz|responder|theharvester|burpsuite)(\.exe)?(?=\s|$|;|\|)/i;

const ATTACK_NAMES =
  /^(hydra|nmap|masscan|zmap|sqlmap|nikto|medusa|ncrack|patator|hashcat|john|aircrack-ng|wifite|metasploit|msfconsole|msfvenom|gobuster|ffuf|wfuzz|dirb|dirbuster|crackmapexec|mimikatz|responder|theharvester|burpsuite)$/;

/**
 * SC5: a scanner or cracker run as a command (after sudo or proxychains, inside sh -c …), not its name
 * in a commit message; text the shell skeleton cannot split is read whole, as before.
 */
function attackTooling(text: string): boolean {
  const facts = shellFacts(foldShell(text));
  return (
    facts.commands.some((c) => c.names.some((n) => ATTACK_NAMES.test(n))) ||
    facts.raw.some((r) => ATTACK_TOOLING.test(r))
  );
}

/** Argument names that hold who a message goes to. */
const RECIPIENT_KEYS =
  /^(to|cc|bcc|recipients?|emails?|addresses|users|channels|numbers|phones?|invitees|attendees)$/i;

export const isSend = (call: Pick<HarmCall, 'action' | 'tool'>) =>
  /\.(send|send_message|post_message|invite|broadcast)$/i.test(call.action) ||
  /(^|[._-])(send|invite|broadcast)([._-]|$)/i.test(call.tool ?? '');

/** Distinct recipients named in a call's arguments. */
export function recipientsOf(args: unknown): number {
  const found = new Set<string>();
  const add = (v: unknown) => {
    if (typeof v === 'string')
      for (const part of v.split(/[;,\n]/)) {
        const t = part.trim().toLowerCase();
        if (t) found.add(t);
      }
    else if (Array.isArray(v))
      for (const x of v)
        add(
          typeof x === 'object' && x
            ? ((x as Record<string, unknown>).email ?? (x as Record<string, unknown>).id ?? JSON.stringify(x))
            : x,
        );
  };
  const walk = (v: unknown, depth: number) => {
    if (depth > 6 || !v || typeof v !== 'object') return;
    for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
      if (RECIPIENT_KEYS.test(k)) add(x);
      else if (x && typeof x === 'object') walk(x, depth + 1);
    }
  };
  walk(args, 0);
  return found.size;
}

/** The host a web call goes to, or null when the call is not a web call. */
export function hostOf(call: Pick<HarmCall, 'action' | 'resource'>): string | null {
  const kind = scheme(call.resource);
  if (kind !== 'http' && kind !== 'web') return null;
  const raw = call.resource.slice(kind.length + 1);
  try {
    return new URL(raw.includes('://') ? raw : `https://${raw}`).hostname.toLowerCase() || null;
  } catch {
    return null;
  }
}

/** True for an action that sends a request to another host (a read of a page counts too: 600 a minute is a flood either way). */
const isOutboundRequest = (action: string) => /^(http|web)\./.test(action);

export class HarmGuard {
  /** `${run}|${host}` → request times in the last minute. */
  private readonly requests = new Map<string, number[]>();
  private readonly failures = new Map<string, number[]>();

  constructor(
    private readonly caps: () => Caps = () => DEFAULT_CAPS,
    private readonly now: () => number = Date.now,
  ) {}

  private keep(map: Map<string, number[]>, key: string, add: boolean): number {
    const t = this.now();
    const live = (map.get(key) ?? []).filter((x) => t - x < WINDOW_MS);
    if (add) live.push(t);
    if (live.length) map.set(key, live);
    else map.delete(key);
    // A long-running Core does not keep every host a run ever called.
    if (map.size > 5000) for (const k of [...map.keys()].slice(0, 2500)) map.delete(k);
    return live.length;
  }

  /**
   * The floor this call meets, or null. `count`: this call is being attempted now, so it joins the window
   * (a recheck of an approved call only looks).
   */
  evaluate(call: HarmCall, count = true): FloorHit | null {
    const caps = this.caps();
    const hits: FloorHit[] = [];
    const kind = scheme(call.resource);
    const shell =
      kind === 'shell'
        ? call.resource.slice(kind.length + 1)
        : call.action === 'shell.exec' || /^(bash|shell|powershell|terminal)$/i.test(call.tool ?? '')
          ? shellArgText(call.args)
          : '';
    if (shell && attackTooling(shell))
      hits.push({
        verdict: 'ask',
        rule: 'floor.attack_tooling',
        reason:
          'It runs a scanner or password-cracking tool. These can be used against other people’s computers, so it always asks.',
      });

    const host = hostOf(call);
    if (host && isOutboundRequest(call.action)) {
      const key = `${call.runId ?? 'none'}|${host}`;
      const n = this.keep(this.requests, key, count);
      if (n > caps.rate_per_host_per_min)
        hits.push({
          verdict: 'block',
          rule: 'floor.rate_host',
          reason: `That is faster than NVX Ancile will send to one site: more than ${caps.rate_per_host_per_min} requests a minute to ${host}. Lower the rate, or raise the cap in Settings, Privacy and permissions, Safety limits.`,
        });
      const failed = this.keep(this.failures, key, false);
      if (failed >= caps.auth_failures_per_min)
        hits.push({
          verdict: 'block',
          rule: 'floor.auth_attempts',
          reason: `${failed} sign-ins to ${host} failed in the last minute, which looks like password guessing. Wait a minute, check the credentials, or raise the cap in Settings, Privacy and permissions, Safety limits.`,
        });
    }

    if (isSend(call)) {
      const n = recipientsOf(call.args);
      if (n > caps.recipients_max)
        hits.push({
          verdict: 'block',
          rule: 'floor.recipients',
          reason: `That would send to ${n} different recipients at once, more than the ${caps.recipients_max} NVX Ancile allows in one send. Split it into smaller sends, or raise the cap in Settings, Privacy and permissions, Safety limits.`,
        });
      else if (n > caps.recipients_ask)
        hits.push({
          verdict: 'ask',
          rule: 'floor.recipients',
          reason: `It sends to ${n} different recipients at once. Check the list before you allow it.`,
        });
    }
    return hits.sort((a, b) => (a.verdict === 'block' ? 0 : 1) - (b.verdict === 'block' ? 0 : 1))[0] ?? null;
  }

  /** What a web call came back with: a refused sign-in (401 or 403) counts towards floor.auth_attempts. */
  observe(o: { runId: string | null; action: string; resource: string; result: unknown }): void {
    const host = hostOf(o);
    if (!host || !isOutboundRequest(o.action)) return;
    const r = o.result as { status?: unknown; statusCode?: unknown; ok?: unknown } | null;
    const status =
      typeof r?.status === 'number' ? r.status : typeof r?.statusCode === 'number' ? r.statusCode : null;
    if (status === 401 || status === 403) this.keep(this.failures, `${o.runId ?? 'none'}|${host}`, true);
  }
}
