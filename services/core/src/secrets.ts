/**
 * ------------------------------------------------------------------
 *  Title    |  Secrets at rest
 *  Ref      |  DESIGN.md §5.8
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Provider keys, MCP tokens and OAuth refresh tokens are
 *           |  stored encrypted with ANCILE_SECRET_KEY and decrypted
 *           |  only at the moment of use.
 *  How      |  AES-256-GCM from node:crypto with a random 96-bit nonce
 *           |  per value, and the secret's name bound as associated
 *           |  data so a ciphertext cannot be swapped onto another
 *           |  name. (DESIGN.md mentions libsodium secretbox; node's
 *           |  built-in AEAD gives the same guarantees with no native
 *           |  dependency and none of libsodium-wrappers' ESM issues.)
 * ------------------------------------------------------------------
 */

import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import type { Sql } from 'postgres';
import { ulid } from 'ulid';
import { type OwnerAction, requireOwnerAction } from './http/owner';
import { registerSecret } from './obs/redact';

const ALGO = 'aes-256-gcm';
const TAG_BYTES = 16;

export interface Sealed {
  ciphertext: Buffer; // body || tag
  nonce: Buffer;
}

export class SecretBox {
  private readonly key: Buffer;

  constructor(base64Key: string) {
    const key = Buffer.from(base64Key, 'base64');
    if (key.length !== 32) throw new Error('ANCILE_SECRET_KEY must decode to 32 bytes');
    this.key = key;
  }

  seal(name: string, plaintext: string): Sealed {
    const nonce = randomBytes(12);
    const cipher = createCipheriv(ALGO, this.key, nonce);
    cipher.setAAD(Buffer.from(name, 'utf8'));
    const body = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
    // SC3a: a stored secret is known to the secret guard by value from the moment it is saved.
    registerSecret(plaintext);
    return { ciphertext: Buffer.concat([body, cipher.getAuthTag()]), nonce };
  }

  open(name: string, sealed: Sealed): string {
    const body = sealed.ciphertext.subarray(0, sealed.ciphertext.length - TAG_BYTES);
    const tag = sealed.ciphertext.subarray(sealed.ciphertext.length - TAG_BYTES);
    const decipher = createDecipheriv(ALGO, this.key, sealed.nonce);
    decipher.setAAD(Buffer.from(name, 'utf8'));
    decipher.setAuthTag(tag);
    try {
      const plain = Buffer.concat([decipher.update(body), decipher.final()]).toString('utf8');
      registerSecret(plain);
      return plain;
    } catch {
      throw new Error(
        `Secret "${name}" could not be decrypted. ANCILE_SECRET_KEY may have changed; re-enter it in Settings.`,
      );
    }
  }
}

/**
 * The names Core keeps for itself: the licence token and the device key. Everything else in the store is
 * a credential the person gave (a provider key, the GitHub token, a tool server's secret), and only the
 * person can add, replace or remove one (SC3a): the call carries an OwnerAction.
 */
export type SystemSecretName = `license.${string}` | `internal.${string}`;
export const isSystemSecret = (name: string): name is SystemSecretName =>
  name.startsWith('license.') || name.startsWith('internal.');

const CREDENTIAL_OWNER = 'A saved key or token can only be added, replaced or removed by you.';

/** Throws unless a credential write carries the person's capability; Core's own names need none. */
function guardWrite(name: string, owner: OwnerAction | undefined): void {
  if (!isSystemSecret(name)) requireOwnerAction(owner, CREDENTIAL_OWNER);
}

export interface SecretStore {
  get(name: string): Promise<string | undefined>;
  set(name: SystemSecretName, value: string): Promise<void>;
  set(name: string, value: string, owner: OwnerAction): Promise<void>;
  delete(name: SystemSecretName): Promise<void>;
  delete(name: string, owner: OwnerAction): Promise<void>;
  names(): Promise<string[]>;
  /**
   * First-boot import of a provider key the person put in the environment (importEnvKeys): saved only
   * when nothing is saved under that name, and only for the provider keys Core knows. Never replaces.
   */
  seed(name: ImportableKey, value: string): Promise<void>;
  /** Copy a saved value to another name (a move between Core's own names). Nothing to copy: nothing happens. */
  copy(from: string, to: string): Promise<void>;
}

/** A store's writes with the person's capability already attached (see secretsFor). */
export interface OwnedSecrets {
  get(name: string): Promise<string | undefined>;
  names(): Promise<string[]>;
  set(name: string, value: string): Promise<void>;
  delete(name: string): Promise<void>;
}

/** The store, for one request of the person's own: each write carries the OwnerAction the request guard made. */
export function secretsFor(store: SecretStore, owner: OwnerAction): OwnedSecrets {
  return {
    get: (name) => store.get(name),
    names: () => store.names(),
    set: (name, value) => store.set(name, value, owner),
    delete: (name) => store.delete(name, owner),
  };
}

/** For tests and first-boot import before the database is migrated. */
export class MemorySecretStore implements SecretStore {
  private m = new Map<string, Sealed>();
  constructor(private readonly box: SecretBox) {}
  async get(name: string) {
    const s = this.m.get(name);
    return s ? this.box.open(name, s) : undefined;
  }
  async set(name: SystemSecretName, value: string): Promise<void>;
  async set(name: string, value: string, owner: OwnerAction): Promise<void>;
  async set(name: string, value: string, owner?: OwnerAction): Promise<void> {
    guardWrite(name, owner);
    this.m.set(name, this.box.seal(name, value));
  }
  async delete(name: SystemSecretName): Promise<void>;
  async delete(name: string, owner: OwnerAction): Promise<void>;
  async delete(name: string, owner?: OwnerAction): Promise<void> {
    guardWrite(name, owner);
    this.m.delete(name);
  }
  async names() {
    return [...this.m.keys()];
  }
  async seed(name: ImportableKey, value: string) {
    if (!this.m.has(name)) this.m.set(name, this.box.seal(name, value));
  }
  async copy(from: string, to: string) {
    const v = await this.get(from);
    if (v !== undefined) this.m.set(to, this.box.seal(to, v));
  }
}

export class PgSecretStore implements SecretStore {
  constructor(
    private readonly sql: Sql,
    private readonly box: SecretBox,
  ) {}

  async get(name: string): Promise<string | undefined> {
    const rows = await this.sql<
      { ciphertext: Buffer; nonce: Buffer }[]
    >`select ciphertext, nonce from core.secrets where name = ${name}`;
    const row = rows[0];
    return row ? this.box.open(name, { ciphertext: row.ciphertext, nonce: row.nonce }) : undefined;
  }

  async set(name: SystemSecretName, value: string): Promise<void>;
  async set(name: string, value: string, owner: OwnerAction): Promise<void>;
  async set(name: string, value: string, owner?: OwnerAction): Promise<void> {
    guardWrite(name, owner);
    const { ciphertext, nonce } = this.box.seal(name, value);
    await this.sql`
      insert into core.secrets (id, name, ciphertext, nonce) values (${`sec_${ulid()}`}, ${name}, ${ciphertext}, ${nonce})
      on conflict (name) do update set ciphertext = excluded.ciphertext, nonce = excluded.nonce, rotated_at = now()`;
  }

  async delete(name: SystemSecretName): Promise<void>;
  async delete(name: string, owner: OwnerAction): Promise<void>;
  async delete(name: string, owner?: OwnerAction): Promise<void> {
    guardWrite(name, owner);
    await this.sql`delete from core.secrets where name = ${name}`;
  }

  async names(): Promise<string[]> {
    return (await this.sql<{ name: string }[]>`select name from core.secrets order by name`).map(
      (r) => r.name,
    );
  }

  async seed(name: ImportableKey, value: string): Promise<void> {
    const { ciphertext, nonce } = this.box.seal(name, value);
    await this.sql`
      insert into core.secrets (id, name, ciphertext, nonce) values (${`sec_${ulid()}`}, ${name}, ${ciphertext}, ${nonce})
      on conflict (name) do nothing`;
  }

  async copy(from: string, to: string): Promise<void> {
    const v = await this.get(from);
    if (v === undefined) return;
    const { ciphertext, nonce } = this.box.seal(to, v);
    await this.sql`
      insert into core.secrets (id, name, ciphertext, nonce) values (${`sec_${ulid()}`}, ${to}, ${ciphertext}, ${nonce})
      on conflict (name) do update set ciphertext = excluded.ciphertext, nonce = excluded.nonce, rotated_at = now()`;
  }
}

/** Provider keys Ancile will take from the environment once, on first sight. */
export const IMPORTABLE_KEYS = [
  'ANTHROPIC_API_KEY',
  'OPENAI_API_KEY',
  'GOOGLE_GENERATIVE_AI_API_KEY',
  'OPENROUTER_API_KEY',
] as const;
export type ImportableKey = (typeof IMPORTABLE_KEYS)[number];

/**
 * Copy provider keys from the environment into the encrypted store, without
 * overwriting a key set in Settings. After this the store is the source of
 * truth: rotating a key in the UI wins over a stale .env.
 */
export async function importEnvKeys(
  store: SecretStore,
  env: Record<string, string | undefined>,
): Promise<string[]> {
  const have = new Set(await store.names());
  const imported: string[] = [];
  for (const name of IMPORTABLE_KEYS) {
    const value = env[name]?.trim();
    if (value && !have.has(name)) {
      await store.seed(name, value);
      imported.push(name);
    }
  }
  return imported;
}

/**
 * GH1b (review A5): take the provider keys and their companions out of Core's own environment once, at
 * boot, into a plain object that the secret store and the credential routes read from. After this
 * `process.env` holds none of them, so nothing started later (a child, a crash dump, a diagnostics copy)
 * can see them. `names` is secret name → environment variable (ENV_FOR_SECRET).
 */
export function takeEnvSecrets(
  env: Record<string, string | undefined>,
  names: Record<string, string>,
): Record<string, string | undefined> {
  const out: Record<string, string | undefined> = {};
  for (const variable of new Set(Object.values(names))) {
    if (env[variable] === undefined) continue;
    out[variable] = env[variable];
    delete env[variable];
  }
  return out;
}

/**
 * A value set in the environment wins over the one saved in Settings, read
 * at the moment of use (Settings → API keys shows that row as read-only).
 * Writes still go to the store underneath, so removing the variable later
 * falls back to what was saved.
 */
export class EnvFirstSecretStore implements SecretStore {
  constructor(
    private readonly inner: SecretStore,
    private readonly env: Record<string, string | undefined>,
    /** Secret name → the environment variable that overrides it. */
    private readonly envFor: Record<string, string>,
  ) {}

  private fromEnv(name: string): string | undefined {
    const v = this.envFor[name];
    const value = v ? this.env[v]?.trim() || undefined : undefined;
    if (value) registerSecret(value);
    return value;
  }

  async get(name: string) {
    return this.fromEnv(name) ?? (await this.inner.get(name));
  }
  set(name: SystemSecretName, value: string): Promise<void>;
  set(name: string, value: string, owner: OwnerAction): Promise<void>;
  set(name: string, value: string, owner?: OwnerAction): Promise<void> {
    return this.inner.set(name, value, owner as OwnerAction);
  }
  delete(name: SystemSecretName): Promise<void>;
  delete(name: string, owner: OwnerAction): Promise<void>;
  delete(name: string, owner?: OwnerAction): Promise<void> {
    return this.inner.delete(name, owner as OwnerAction);
  }
  seed(name: ImportableKey, value: string) {
    return this.inner.seed(name, value);
  }
  copy(from: string, to: string) {
    return this.inner.copy(from, to);
  }
  async names() {
    const saved = await this.inner.names();
    const env = Object.keys(this.envFor).filter((n) => this.fromEnv(n) !== undefined);
    return [...new Set([...saved, ...env])].sort();
  }
}
