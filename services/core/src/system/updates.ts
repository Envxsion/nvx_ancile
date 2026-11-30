/**
 * ------------------------------------------------------------------
 *  Title    |  Desktop updates
 *  Ref      |  NVX licensing and updates v2 §7 · docs/desktop.md
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  What the desktop host needs to ask nvx.sh for updates
 *           |  (the channel, and the licence token when one is held),
 *           |  and what it found, so the Cockpit can say so. Pro
 *           |  arrives and leaves only by update.
 *  How      |  GET/PUT /api/v1/system/updates: the channel (stable or
 *           |  beta), kept in settings. GET /internal/v1/desktop/
 *           |  updates (service token: only the desktop host has it):
 *           |  {channel, token, updates}: license.token, else license.last_token
 *           |  (kept through a revocation, so nvx.sh can tell a Pro
 *           |  that ended from a fresh reinstall). It is given in every edition:
 *           |  a free install that turned a key on asks for Pro with
 *           |  it. POST /internal/v1/desktop/update-offer {version,
 *           |  edition, downgrade, older}: the update now waiting in the
 *           |  tray menu (older: a rollback the tray warns about);
 *           |  DELETE clears it. GET /api/v1/system/update-offer
 *           |  reads it back as update, pro (crossing to Pro) or
 *           |  downgrade (Pro ended: back to the free edition).
 *           |  The Beta channel is a Pro extra (feature `desktop`): a
 *           |  free install, or a Pro one that lapsed, stays on
 *           |  stable, and PUT beta answers 402 pro.feature_required.
 *           |  POST /internal/v1/desktop/download-proof {path} (service
 *           |  token only): the shell asks just before it downloads and
 *           |  gets {name, value}, the X-NVX-Device-Proof header, signed
 *           |  over /api/updates/download/<id>, this device id, a fresh
 *           |  ts and the sha256 of the token the shell sends (LD1). The
 *           |  install key and a browser's session never reach it: the
 *           |  /internal/v1 guard takes the service token and nothing else.
 *  Note     |  The token never appears in a log line or an /api reply.
 *           |  The offer is kept in memory: the host reports it again
 *           |  after every check, and a restart (an install) clears it.
 * ------------------------------------------------------------------
 */

import { AncileError, license } from '@nvx/contracts';
import { Hono } from 'hono';
import { z } from 'zod';
import type { AppEnv } from '../app';
import { body } from '../http/body';
import type { DeviceKey } from '../license/device';
import type { HostBackend } from '../license/tokens';
import type { SettingsStore } from '../settings';

export const UpdateChannel = z.enum(['stable', 'beta']);
export type UpdateChannel = z.infer<typeof UpdateChannel>;

const CHANNEL = 'updates.channel';
const TOKEN = 'license.token';
/**
 * The last token this install was given. Never cleared when the server
 * revokes or releases the licence, only when the person moves it to another
 * computer: nvx.sh measures the 90 days from it, and a Pro install that sends
 * no token is held (a fresh reinstall), not moved to the free edition.
 */
const LAST_TOKEN = 'license.last_token';
/** The last `updates` answer of the daily licence refresh: pro, free or halt (pro/free.ts UPDATES_KEY). */
const UPDATES = 'license.updates';

/** The only address a download proof is made for: the v3 download route on the product host, no query. */
const DOWNLOAD_PATH = /^\/api\/updates\/download\/[A-Za-z0-9._~-]{1,128}$/;

/** Asked at the moment of use: may this install follow the Beta channel? */
export type CanBeta = () => boolean;

async function channelOf(settings: SettingsStore, canBeta: CanBeta = () => true): Promise<UpdateChannel> {
  const v = UpdateChannel.safeParse(await settings.get(CHANNEL));
  return v.success && (v.data !== 'beta' || canBeta()) ? v.data : 'stable';
}

/** The channel the host follows now: beta only while this install may. */
export const readUpdateChannel = channelOf;

/**
 * Choose the channel. The one place that checks the Beta channel is Pro's, so the route and the held-settings
 * adapter that puts an old choice back both answer 402 pro.feature_required for it, and neither writes.
 */
export async function setUpdateChannel(
  settings: SettingsStore,
  channel: UpdateChannel,
  opts: { canBeta?: CanBeta | undefined; onChannel?: (() => void) | undefined } = {},
): Promise<void> {
  if (channel === 'beta' && opts.canBeta && !opts.canBeta())
    throw new AncileError({
      code: 'pro.feature_required',
      title: 'The Beta channel is part of NVX Ancile Pro',
      hint: 'Turn on Pro in Settings → This computer. Updates stay on the stable channel until then.',
      status: 402,
      errorClass: 'permanent',
      context: { feature: 'desktop' },
    });
  await settings.set(CHANNEL, channel);
  opts.onChannel?.();
}

/** The update the host is offering, shared by the internal and public routes. */
export class UpdateOfferBox {
  private current: license.UpdateOffer['offer'] = null;

  constructor(
    /** Is this build Pro? A Pro offer to a free build is Pro arriving. */
    private readonly proBuild: () => boolean,
    private readonly now: () => Date = () => new Date(),
    /** The offer moved (a new one, progress, state, or gone): the Cockpit asks again (IB1: desktop.changed). */
    private readonly onChange: () => void = () => undefined,
  ) {}

  /** The offer as the shell last reported it (progress and state change as it works). */
  set(r: license.UpdateOfferReport): void {
    const kind: license.UpdateOfferKind = r.downgrade
      ? 'downgrade'
      : r.edition === 'pro' && !this.proBuild()
        ? 'pro'
        : 'update';
    this.current = {
      version: r.version,
      edition: r.edition,
      kind,
      older: r.older ?? false,
      // Kept from the first report of this version, so progress does not move "found at".
      found_at: this.current?.version === r.version ? this.current.found_at : this.now().toISOString(),
      notes: r.notes ?? null,
      size_bytes: r.size_bytes ?? null,
      state: r.state ?? 'available',
      progress: r.progress ?? null,
      when: r.when ?? 'none',
      scheduled_for: r.scheduled_for ?? null,
      error: r.error ?? null,
      previous_version: r.previous_version ?? null,
    };
    this.onChange();
  }

  clear(): void {
    const had = this.current !== null;
    this.current = null;
    if (had) this.onChange();
  }

  get(): license.UpdateOffer {
    return { offer: this.current };
  }
}

/** The channel and the update on offer, for Settings and Admin → Licence: public, no token. */
export function updateRoutes(deps: {
  settings: SettingsStore;
  offer: UpdateOfferBox;
  canBeta?: CanBeta;
  /** The channel was changed (IB1: desktop.changed). */
  onChannel?: () => void;
}) {
  const r = new Hono<AppEnv>();
  r.get('/system/updates', async (c) =>
    c.json({
      channel: await channelOf(deps.settings, deps.canBeta),
      beta_available: deps.canBeta?.() ?? true,
    }),
  );
  r.put('/system/updates', async (c) => {
    const req = await body(c, z.object({ channel: UpdateChannel }).strict());
    await setUpdateChannel(deps.settings, req.channel, { canBeta: deps.canBeta, onChannel: deps.onChannel });
    return c.json({ channel: req.channel });
  });
  r.get('/system/update-offer', (c) => {
    c.header('cache-control', 'no-store');
    return c.json(deps.offer.get());
  });
  return r;
}

/** For the desktop host only (service token): the channel and licence token, and what it found. */
export function updateInternalRoutes(deps: {
  settings: SettingsStore;
  offer: UpdateOfferBox;
  canBeta?: CanBeta;
  /** The desktop app: where the licence token is kept for the shell to put in the keychain (license/tokens.ts). */
  tokens?: HostBackend;
  /** Signs the download proof (LD1). Absent: the route answers 404, as on a build with no device key. */
  proof?: { device: DeviceKey; deviceId: () => Promise<string>; now?: () => number };
}) {
  const r = new Hono<AppEnv>();
  r.get('/desktop/updates', async (c) => {
    const token =
      (await deps.settings.get<string>(TOKEN)) ?? (await deps.settings.get<string>(LAST_TOKEN)) ?? null;
    c.header('cache-control', 'no-store');
    const said = await deps.settings.get<string>(UPDATES);
    return c.json({
      channel: await channelOf(deps.settings, deps.canBeta),
      token,
      // What the last licence refresh said about Pro updates; null before it has said anything.
      updates: said === 'pro' || said === 'free' || said === 'halt' ? said : null,
    });
  });
  // The shell fetches the licence tokens to keep them in the keychain, then says it has (PF1).
  r.get('/desktop/licence', (c) => {
    if (!deps.tokens)
      throw new AncileError({
        code: 'request.not_found',
        title: 'Not found',
        hint: 'There is no keychain host here.',
        status: 404,
        errorClass: 'permanent',
      });
    c.header('cache-control', 'no-store');
    return c.json(deps.tokens.snapshot());
  });
  r.post('/desktop/licence/saved', async (c) => {
    const req = await body(c, z.object({ rev: z.number().int().nonnegative() }).strict());
    await deps.tokens?.markSaved(req.rev);
    return c.json({ ok: true });
  });
  // The proof the shell sends with its Authorization header on a v3 download (LD1).
  r.post('/desktop/download-proof', async (c) => {
    const req = await body(c, z.object({ path: z.string().max(300) }).strict());
    if (!deps.proof || !DOWNLOAD_PATH.test(req.path))
      throw new AncileError({
        code: deps.proof ? 'request.invalid' : 'request.not_found',
        title: deps.proof ? 'That is not a download address' : 'Not found',
        hint: deps.proof
          ? 'The path must be /api/updates/download/<release id>, with no query.'
          : 'There is no device key here.',
        status: deps.proof ? 400 : 404,
        errorClass: 'permanent',
      });
    const token =
      (await deps.settings.get<string>(TOKEN)) ?? (await deps.settings.get<string>(LAST_TOKEN)) ?? null;
    if (!token)
      throw new AncileError({
        code: 'update.no_licence',
        title: 'No licence is held for this download',
        hint: 'Turn Pro on in Settings, then check for updates again.',
        status: 409,
        errorClass: 'permanent',
      });
    c.header('cache-control', 'no-store');
    return c.json({
      name: 'X-NVX-Device-Proof',
      value: deps.proof.device.proof({
        method: 'GET',
        path: req.path,
        deviceId: await deps.proof.deviceId(),
        token,
        nowMs: (deps.proof.now ?? Date.now)(),
      }),
    });
  });
  r.post('/desktop/update-offer', async (c) => {
    deps.offer.set(await body(c, license.UpdateOfferReport));
    return c.json(deps.offer.get());
  });
  r.delete('/desktop/update-offer', (c) => {
    deps.offer.clear();
    return c.json(deps.offer.get());
  });
  return r;
}
