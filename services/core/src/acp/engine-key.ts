/**
 * ------------------------------------------------------------------
 *  Title    |  "Use my stored key for this tool"
 *  Ref      |  DESIGN.md §5.12 · docs/engines.md · GH1d
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  An engine Ancile starts (Gemini CLI, Codex, Copilot and
 *           |  the others) no longer sees a *_API_KEY from Core's own
 *           |  shell: a child's environment is an allow-list
 *           |  (permissions/childEnv.ts). A key can still reach one
 *           |  engine, on purpose: the person picks a key saved in
 *           |  Settings for that engine, and Core hands it to that
 *           |  engine's process only, as the one variable the engine's
 *           |  catalogue entry names.
 *  How      |  Off by default: nothing is handed over until a key is
 *           |  chosen. The choice is one saved key per engine, and only
 *           |  one the catalogue says fits that engine (`stored_key`).
 *           |  keyEnvFor() reads the value at the moment an engine
 *           |  process starts and returns exactly one variable, or
 *           |  nothing; the spawn sites pass it as `extra`, the way the
 *           |  credit key reaches Claude Code. The card sees only
 *           |  storedKeyView(): which key is chosen, never a value, a
 *           |  last four or a length.
 *  Note     |  Never in a log, a trace, an /api answer or an error: no
 *           |  function here returns a value to anything but the
 *           |  spawner. A terminal tab (a sign-in) and an engine's own
 *           |  tool commands never get it.
 * ------------------------------------------------------------------
 */

import type { CredentialId, EngineStoredKey, EngineStoredKeys } from '@nvx/contracts';
import { CREDENTIALS } from '../credentials/routes';
import type { SecretStore } from '../secrets';
import type { EngineDefinition } from './catalog';
import { engineErrors } from './errors';

/** The saved keys as the engine registry reads them: names to show, and a value only when a process starts. */
export interface EngineKeySource {
  /** The keys that are saved, by credential id and the name Settings › API keys gives them. */
  saved(): Promise<{ id: CredentialId; name: string }[]>;
  /** The name Settings gives a key, saved or not. */
  nameOf(id: CredentialId): string;
  /** The saved value; undefined when the key is not saved. Only the spawn path reads it. */
  value(id: CredentialId): Promise<string | undefined>;
}

type KeyTable = Record<string, { name: string; secret: string }>;

/** The source over the encrypted secret store and Settings › API keys' table. */
export function engineKeySource(
  secrets: Pick<SecretStore, 'get' | 'names'>,
  table: KeyTable = CREDENTIALS,
): EngineKeySource {
  return {
    async saved() {
      const names = new Set(await secrets.names());
      return (Object.entries(table) as [CredentialId, KeyTable[string]][])
        .filter(([, d]) => d.secret !== '' && names.has(d.secret))
        .map(([id, d]) => ({ id, name: d.name }));
    },
    nameOf: (id) => table[id]?.name ?? id,
    async value(id) {
      const secret = table[id]?.secret;
      return secret ? secrets.get(secret) : undefined;
    },
  };
}

/**
 * What a start of this engine's own process is handed: exactly one variable, or nothing. Nothing when no key is
 * chosen (the default), when the engine takes none, when the choice is not one its catalogue entry allows, and when
 * the key is no longer saved.
 */
export async function keyEnvFor(
  def: Pick<EngineDefinition, 'stored_key'>,
  chosen: string | null | undefined,
  src: EngineKeySource | undefined,
): Promise<Record<string, string>> {
  const decl = def.stored_key;
  if (!decl || !chosen || !src) return {};
  if (!decl.from.includes(chosen as CredentialId)) return {};
  const value = (await src.value(chosen as CredentialId).catch(() => undefined))?.trim();
  return value ? { [decl.env]: value } : {};
}

/** What the card shows: which key is chosen and which can be, by name. Never a value. */
export async function storedKeyView(
  def: Pick<EngineDefinition, 'stored_key'>,
  chosen: string | null | undefined,
  src: EngineKeySource | undefined,
): Promise<EngineStoredKey | null> {
  const decl = def.stored_key;
  if (!decl) return null;
  const saved = src ? await src.saved().catch(() => []) : [];
  const choices = saved.filter((k) => decl.from.includes(k.id));
  const id = chosen && decl.from.includes(chosen as CredentialId) ? (chosen as CredentialId) : null;
  return {
    env: decl.env,
    chosen: id ? { id, name: src?.nameOf(id) ?? id } : null,
    missing: id !== null && !choices.some((k) => k.id === id),
    choices,
  };
}

/* ---- GH1f: engines that use several providers ----------------------------------------------- */

/** A list of key ids as the person chose it: each once, in order. */
export const orderedOnce = (ids: readonly string[] | null | undefined): CredentialId[] => [
  ...new Set((ids ?? []) as CredentialId[]),
];

/**
 * What a start of a several-provider engine's own process is handed: each chosen key that is still saved, under the
 * variable its entry names for that provider, plus the provider switch (goose's GOOSE_PROVIDER) from the first of them.
 * Nothing when none is chosen (the default); a key with no variable in the entry, or no longer saved, hands nothing.
 */
export async function keysEnvFor(
  def: Pick<EngineDefinition, 'stored_keys'>,
  chosen: readonly string[] | null | undefined,
  src: EngineKeySource | undefined,
): Promise<Record<string, string>> {
  const decl = def.stored_keys;
  if (!decl || !src) return {};
  const out: Record<string, string> = {};
  let provider: { env: string; value: string } | null = null;
  for (const id of orderedOnce(chosen)) {
    const env = decl.env[id];
    if (!env) continue;
    const value = (await src.value(id).catch(() => undefined))?.trim();
    if (!value) continue;
    out[env] = value;
    const pv = decl.provider?.value[id];
    if (!provider && decl.provider && pv) provider = { env: decl.provider.env, value: pv };
  }
  if (provider) out[provider.env] = provider.value;
  return out;
}

/**
 * The list of keys the person may choose for this engine, or the plain refusal. An engine that uses several providers
 * takes any saved key it has a variable for (all or nothing: one that cannot be handed over refuses the whole choice,
 * so nothing is half taken); an engine with one provider takes at most the one its entry names; one with neither takes
 * none. Names in every message, never a value.
 */
export async function checkKeyChoice(
  def: Pick<EngineDefinition, 'name' | 'stored_key' | 'stored_keys'>,
  keys: readonly string[],
  src: EngineKeySource | undefined,
): Promise<CredentialId[]> {
  const list = orderedOnce(keys);
  const nameOf = (k: CredentialId) => src?.nameOf(k) ?? k;
  const multi = def.stored_keys;
  const single = def.stored_key;
  if (!multi && !single) throw engineErrors.keyUnsupported(def.name);
  if (single) {
    if (list.length > 1) throw engineErrors.keyTooMany(def.name, single.from.map(nameOf));
    if (list[0] && !single.from.includes(list[0]))
      throw engineErrors.keyWrongKind(def.name, nameOf(list[0]), single.from.map(nameOf));
  } else {
    const unknown = list.filter((k) => !multi?.env[k]);
    if (unknown.length) throw engineErrors.keyNoVariable(def.name, unknown.map(nameOf));
  }
  const saved = list.length ? ((await src?.saved().catch(() => [])) ?? []) : [];
  const notSaved = list.find((k) => !saved.some((s) => s.id === k));
  if (notSaved) throw engineErrors.keyNotSaved(nameOf(notSaved));
  return list;
}

/** What the card shows for a several-provider engine: the saved keys it has a variable for, the list chosen, and the provider. */
export async function storedKeysView(
  def: Pick<EngineDefinition, 'stored_keys'>,
  chosen: readonly string[] | null | undefined,
  src: EngineKeySource | undefined,
): Promise<EngineStoredKeys | null> {
  const decl = def.stored_keys;
  if (!decl) return null;
  const saved = src ? await src.saved().catch(() => []) : [];
  const isSaved = (id: CredentialId) => saved.some((k) => k.id === id);
  const nameOf = (id: CredentialId) => src?.nameOf(id) ?? id;
  const list = orderedOnce(chosen).flatMap((id) => {
    const env = decl.env[id];
    return env ? [{ id, name: nameOf(id), env, missing: !isSaved(id) }] : [];
  });
  const first = list.find((k) => !k.missing && decl.provider?.value[k.id]);
  return {
    choices: saved.flatMap((k) => {
      const env = decl.env[k.id];
      return env ? [{ id: k.id, name: k.name, env }] : [];
    }),
    chosen: list,
    provider:
      first && decl.provider
        ? { env: decl.provider.env, value: decl.provider.value[first.id] as string, from: first.id }
        : null,
  };
}
