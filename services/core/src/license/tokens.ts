/**
 * ------------------------------------------------------------------
 *  Title    |  Where the licence token is kept
 *  Ref      |  PF1 (spec PF1) · DESIGN.md §9
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  The licence token (license.token) and the last one this
 *           |  install was given (license.last_token) are credentials.
 *           |  They are kept out of Core's settings table, where any
 *           |  backup, export or support bundle of settings would
 *           |  carry them.
 *  How      |  withLicenceTokens() wraps the settings store: every
 *           |  other key goes to settings as before, and these two go to
 *           |  a TokenBackend, so the free build, the update route and
 *           |  the Pro module (which asks settings for them) need no
 *           |  change.
 *           |    - Server mode: SecretBackend, Core's encrypted secret
 *           |      store, by name.
 *           |    - Desktop app: HostBackend. The shell keeps them in the
 *           |      OS keychain and hands them to Core in its environment
 *           |      (ANCILE_LICENSE_TOKEN, ANCILE_LICENSE_LAST_TOKEN),
 *           |      like the other keychain secrets. A token Core is
 *           |      given later (a key turned on, a refresh) is queued
 *           |      for the shell (`licence.sync`), which fetches it over
 *           |      the service token, saves it in the keychain and
 *           |      says so (`saved`).
 *           |  migrateLicenceTokens() moves a value an older version left
 *           |  in settings, once, and deletes it from settings: at once
 *           |  in server mode, and in the desktop app once the shell
 *           |  has saved it in the keychain.
 *  Note     |  A token is never logged, never put in an /api answer,
 *           |  a trace or an error. The only route that gives it out is
 *           |  the shell's, behind the service token.
 * ------------------------------------------------------------------
 */

import { registerSecret } from '../obs/redact';
import { isSystemSecret, type SecretStore } from '../secrets';
import type { SettingsStore } from '../settings';

export const TOKEN_KEY = 'license.token';
export const LAST_TOKEN_KEY = 'license.last_token';
/** Where the device key is kept (license/device.ts), beside the tokens but never in settings. */
export const DEVICE_KEY_NAME = 'license.device_key';
export const TOKEN_KEYS: readonly string[] = [TOKEN_KEY, LAST_TOKEN_KEY];

/** Where the two tokens live. A null value removes one. */
export interface TokenBackend {
  get(key: string): Promise<string | undefined>;
  set(key: string, value: string | null): Promise<void>;
}

/** Server mode: the encrypted secret store, under the same names. */
export class SecretBackend implements TokenBackend {
  constructor(private readonly secrets: SecretStore) {}
  get(key: string) {
    return this.secrets.get(key);
  }
  async set(key: string, value: string | null) {
    if (!isSystemSecret(key)) throw new Error(`${key} is not a licence name`);
    if (value === null) await this.secrets.delete(key);
    else await this.secrets.set(key, value);
  }
}

/** What the shell fetches to put in the keychain. */
export interface TokenSnapshot {
  /** 0 until something changes in this run: the shell then leaves the keychain as it is. */
  rev: number;
  token: string | null;
  last_token: string | null;
  /** This computer's device key (LD1), for the keychain. Only the shell, over the service token, ever sees it. */
  device_key: string | null;
}

/** The desktop app: held in memory from the shell's environment, written back through the shell. */
export class HostBackend implements TokenBackend {
  private readonly held = new Map<string, string>();
  private rev = 0;
  private saved = 0;
  /** Settings keys an older version left behind, removed once the keychain has the value. */
  private legacy: { rev: number; keys: string[] }[] = [];
  private onSaved: (keys: string[]) => Promise<void> = async () => undefined;
  private notify: () => void = () => undefined;

  constructor(
    initial: {
      token?: string | undefined;
      last_token?: string | undefined;
      device_key?: string | undefined;
    } = {},
  ) {
    if (initial.token) this.hold(TOKEN_KEY, initial.token);
    if (initial.last_token) this.hold(LAST_TOKEN_KEY, initial.last_token);
    if (initial.device_key) this.hold(DEVICE_KEY_NAME, initial.device_key);
  }

  /**
   * Keep a value, and make it known to the secret guard by value (SC3a): the desktop app's tokens come from
   * the host's keychain, not through the secret store that registers a stored value, so a licence token or
   * the device key could otherwise be put into a request or a tool result unseen.
   */
  private hold(key: string, value: string): void {
    this.held.set(key, value);
    registerSecret(value);
  }

  /** Called when there is something for the shell to save (queues `licence.sync`). */
  onChange(fn: () => void): void {
    this.notify = fn;
  }

  /** Called with the legacy settings keys to delete once the shell has saved them. */
  onLegacySaved(fn: (keys: string[]) => Promise<void>): void {
    this.onSaved = fn;
  }

  async get(key: string) {
    return this.held.get(key);
  }

  async set(key: string, value: string | null) {
    if (value === null) this.held.delete(key);
    else this.hold(key, value);
    this.rev++;
    this.notify();
  }

  /** Settings keys whose value moved here: settings keeps its copy until the shell has saved this revision. */
  waitFor(keys: string[]): void {
    if (keys.length > 0) this.legacy.push({ rev: this.rev, keys });
  }

  /** Is anything waiting for the shell? */
  get pending(): boolean {
    return this.rev > this.saved;
  }

  snapshot(): TokenSnapshot {
    return {
      rev: this.rev,
      token: this.held.get(TOKEN_KEY) ?? null,
      last_token: this.held.get(LAST_TOKEN_KEY) ?? null,
      device_key: this.held.get(DEVICE_KEY_NAME) ?? null,
    };
  }

  /** The shell has the tokens up to `rev` in the keychain. */
  async markSaved(rev: number): Promise<void> {
    this.saved = Math.max(this.saved, Math.min(rev, this.rev));
    const done = this.legacy.filter((l) => l.rev <= this.saved);
    this.legacy = this.legacy.filter((l) => l.rev > this.saved);
    const keys = [...new Set(done.flatMap((l) => l.keys))];
    if (keys.length > 0) await this.onSaved(keys);
  }

  /** From the environment, and gone from it: no child process of Core inherits a token. */
  static fromEnv(env: NodeJS.ProcessEnv): HostBackend {
    const b = new HostBackend({
      token: env.ANCILE_LICENSE_TOKEN,
      last_token: env.ANCILE_LICENSE_LAST_TOKEN,
      device_key: env.ANCILE_DEVICE_KEY,
    });
    delete env.ANCILE_LICENSE_TOKEN;
    delete env.ANCILE_LICENSE_LAST_TOKEN;
    delete env.ANCILE_DEVICE_KEY;
    return b;
  }
}

/** Throws if either token is still in the environment: called at the top of main(), before anything is spawned. */
export function assertNoLicenceTokensInEnv(env: NodeJS.ProcessEnv): void {
  for (const name of ['ANCILE_LICENSE_TOKEN', 'ANCILE_LICENSE_LAST_TOKEN', 'ANCILE_DEVICE_KEY'])
    if (name in env) throw new Error(`${name} must not be in the environment once start-up begins`);
}

/** The settings store, with the two tokens kept elsewhere. */
export function withLicenceTokens(base: SettingsStore, tokens: TokenBackend): SettingsStore {
  return {
    async get<T>(key: string) {
      return TOKEN_KEYS.includes(key) ? ((await tokens.get(key)) as T | undefined) : base.get<T>(key);
    },
    async set(key: string, value: unknown) {
      if (!TOKEN_KEYS.includes(key)) return base.set(key, value);
      await tokens.set(key, typeof value === 'string' && value ? value : null);
    },
  };
}

/**
 * Move a token an older version left in settings. The server-mode backend takes it and settings forgets it
 * at once. In the desktop app the value is kept for the shell, and settings forgets it when the shell says
 * the keychain has it (HostBackend.onLegacySaved). Returns the keys moved.
 */
export async function migrateLicenceTokens(settings: SettingsStore, tokens: TokenBackend): Promise<string[]> {
  const moved: string[] = [];
  const waiting: string[] = [];
  for (const key of TOKEN_KEYS) {
    const old = await settings.get<unknown>(key);
    if (old === undefined || old === null) continue;
    const value = typeof old === 'string' && old ? old : null;
    if (value && (await tokens.get(key)) === undefined) {
      await tokens.set(key, value);
      moved.push(key);
      // The desktop app keeps the settings copy until the keychain has the value.
      if (tokens instanceof HostBackend) {
        waiting.push(key);
        continue;
      }
    }
    await settings.set(key, null);
  }
  if (tokens instanceof HostBackend) tokens.waitFor(waiting);
  return moved;
}
