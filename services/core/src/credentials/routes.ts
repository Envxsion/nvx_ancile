/**
 * ------------------------------------------------------------------
 *  Title    |  /credentials: Settings → API keys
 *  Ref      |  DESIGN.md §5.8 · docs/configuration.md (API keys)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Add, replace and remove every key and token NVX Ancile
 *           |  uses, kept encrypted in the secret store.
 *  How      |  One table maps each credential to its secret name, the
 *           |  environment variable that overrides it, and how a new
 *           |  value is checked before it is saved: a one-token model
 *           |  call (the setup tester), the Controller asking RunPod,
 *           |  the service's own "who am I", or only its shape.
 *  Note     |  A value never leaves this module towards the browser or
 *           |  a log: responses carry `set` and `last4` only, and any
 *           |  error raised while checking is scrubbed of the value
 *           |  before it is thrown on (the redactor is a second line,
 *           |  not the first).
 * ------------------------------------------------------------------
 */

import {
  AncileError,
  type CredentialCheck,
  CredentialId,
  type CredentialStatus,
  isPersonalAnthropicKey,
  last4,
  type PlanCredit,
  type ProviderId,
  type ProviderInfoList,
  SaveCredentialRequest,
} from '@nvx/contracts';
import { CircuitBreaker, ClassifiedError, classifyStatus, guarded } from '@nvx/resilience';
import { Hono } from 'hono';
import type { AppEnv } from '../app';
import { RUNPOD_KEY_SECRET } from '../compute/routes';
import { tracedFetch } from '../context';
import {
  CLOUDFLARE_ACCOUNT_ID_SECRET,
  knownProfile,
  PROFILES,
  providerInfo,
  recogniseKey,
} from '../gateway/profiles';
import { ANTHROPIC_WORKSPACE_SECRET, DEFAULT_SECRET } from '../gateway/providers';
import type { ModelRegistry } from '../gateway/registry';
import { body } from '../http/body';
import { type OwnerAction, ownerOf } from '../http/owner';
import { TYPESAFE_KEY_SECRET } from '../permissions/auto/wire';
import { GITHUB_TOKEN_SECRET } from '../repos/github';
import { SEARCH_CREDENTIALS } from '../search/keys';
import type { SecretStore } from '../secrets';
import { offeredBy, switchedOnByKey } from '../setup/key-check';
import {
  modelsOf,
  type ProviderTester,
  regionFrom,
  saveRegion,
  testFailed,
  workspaceNeeded,
} from '../setup/routes';

export const HUGGINGFACE_TOKEN_SECRET = 'huggingface.token';
export const MEMORY_REMOTE_SECRET = 'memory.remote';
/** The account a Cloudflare token runs under. Not secret, but kept beside the token (same store, same override). */
export const CLOUDFLARE_ACCOUNT_SECRET = CLOUDFLARE_ACCOUNT_ID_SECRET;

interface Definition {
  name: string;
  secret: string;
  env: string;
  check: CredentialCheck;
}

/** A key-billed provider's row, from its profile. */
function providerCredential(id: string): Definition {
  const p = knownProfile(id);
  const secret = p?.secret ?? DEFAULT_SECRET[id] ?? '';
  return { name: p?.name ?? id, secret, env: secret, check: 'provider' };
}

export const CREDENTIALS: Record<CredentialId, Definition> = {
  anthropic: {
    name: 'Anthropic',
    secret: DEFAULT_SECRET.anthropic ?? '',
    env: 'ANTHROPIC_API_KEY',
    check: 'provider',
  },
  openai: { name: 'OpenAI', secret: DEFAULT_SECRET.openai ?? '', env: 'OPENAI_API_KEY', check: 'provider' },
  google: {
    name: 'Google',
    secret: DEFAULT_SECRET.google ?? '',
    env: 'GOOGLE_GENERATIVE_AI_API_KEY',
    check: 'provider',
  },
  openrouter: {
    name: 'OpenRouter',
    secret: DEFAULT_SECRET.openrouter ?? '',
    env: 'OPENROUTER_API_KEY',
    check: 'provider',
  },
  runpod: { name: 'RunPod', secret: RUNPOD_KEY_SECRET, env: 'RUNPOD_API_KEY', check: 'controller' },
  // TODO(phase-5): hand the token to new GPU nodes (HF_TOKEN in the pod's environment) via the Controller.
  huggingface: { name: 'Hugging Face', secret: HUGGINGFACE_TOKEN_SECRET, env: 'HF_TOKEN', check: 'service' },
  github: { name: 'GitHub', secret: GITHUB_TOKEN_SECRET, env: 'GITHUB_TOKEN', check: 'service' },
  memory_remote: {
    name: 'Memory backup remote',
    secret: MEMORY_REMOTE_SECRET,
    env: 'ANCILE_MEMORY_REMOTE',
    check: 'format',
  },
  // Auto mode's reviewer, called directly (docs/auto-mode.md). Checked by shape only:
  // a test call would itself be a paid decision.
  // PV1: the profile table (gateway/profiles.ts) names each one's secret; the environment variable is the same name.
  deepseek: providerCredential('deepseek'),
  moonshot: providerCredential('moonshot'),
  minimax: providerCredential('minimax'),
  zai: providerCredential('zai'),
  qwen: providerCredential('qwen'),
  xai: providerCredential('xai'),
  mistral: providerCredential('mistral'),
  hopscotch: providerCredential('hopscotch'),
  typesafe: { name: 'TypeSafe (Jev)', secret: TYPESAFE_KEY_SECRET, env: 'TYPESAFE_API_KEY', check: 'format' },
  // Free Clef and Clef-flash decisions (docs/decisions.md). Checked with Cloudflare's token verify call, which costs nothing.
  cloudflare: {
    name: 'Cloudflare Workers AI',
    secret: 'CLOUDFLARE_API_TOKEN',
    env: 'CLOUDFLARE_API_TOKEN',
    check: 'service',
  },
  // Perplexity's decision routes (decisions/catalogue.ts). Checked by shape: a test decision is paid, and its chat
  // API is a private preview, so a model call would fail for a key that decides perfectly well.
  perplexity: { ...providerCredential('perplexity'), check: 'format' },
  // WB2a: the search layer's engine keys (search/engines). Checked by shape: a test search would spend a query.
  ...SEARCH_CREDENTIALS,
};

/** Secret name → the environment variable that wins over it (for EnvFirstSecretStore). */
export const ENV_FOR_SECRET: Record<string, string> = {
  ...Object.fromEntries(Object.values(CREDENTIALS).map((d) => [d.secret, d.env])),
  // The workspace a personal Anthropic key bills, beside ANTHROPIC_API_KEY.
  [ANTHROPIC_WORKSPACE_SECRET]: 'ANTHROPIC_WORKSPACE_ID',
  // The account a Cloudflare token runs under.
  [CLOUDFLARE_ACCOUNT_SECRET]: 'CLOUDFLARE_ACCOUNT_ID',
  // The region of a provider that has them (Moonshot, MiniMax, Qwen, Z.ai), beside its key.
  ...Object.fromEntries(
    PROFILES.flatMap((p) => (p.regionSecret ? [[p.regionSecret, p.regionSecret] as const] : [])),
  ),
};

/** Checks a token with the service it belongs to. Throws on any failure. */
export type ServiceCheck = (id: 'huggingface' | 'github', token: string) => Promise<void>;

const breaker = new CircuitBreaker();

/** The real service check: Hugging Face's and GitHub's own "who am I". */
export const liveServiceCheck: ServiceCheck = async (id, token) => {
  const url = id === 'github' ? 'https://api.github.com/user' : 'https://huggingface.co/api/whoami-v2';
  await guarded(
    { key: `credentials.${id}`, breaker, timeoutMs: 10_000, retry: { maxAttempts: 2 } },
    async (signal) => {
      const res = await tracedFetch(url, {
        signal,
        headers: {
          authorization: `Bearer ${token}`,
          accept: 'application/json',
          ...(id === 'github' && { 'x-github-api-version': '2022-11-28' }),
        },
      });
      await res.body?.cancel();
      if (!res.ok)
        throw new ClassifiedError(classifyStatus(res.status), `${id} answered ${res.status}`, {
          status: res.status,
        });
    },
  );
};

/**
 * The real Cloudflare check: token verify, which spends no neurons. An account-owned token verifies at
 * /accounts/{id}/tokens/verify and a user token at /user/tokens/verify (the second is on
 * developers.cloudflare.com/fundamentals/api/get-started/create-token, checked 2026-10-20; the account
 * form is from Cloudflare's API reference and not re-read that day), so the account form is tried
 * first and a 401/403/404 from it falls back to the user form.
 */
export type CloudflareCheck = (token: string, accountId: string) => Promise<void>;

export const liveCloudflareCheck: CloudflareCheck = async (token, accountId) => {
  const base = 'https://api.cloudflare.com/client/v4';
  const verify = (path: string) =>
    guarded(
      { key: 'credentials.cloudflare', breaker, timeoutMs: 10_000, retry: { maxAttempts: 2 } },
      async (signal) => {
        const res = await tracedFetch(`${base}${path}`, {
          signal,
          headers: { authorization: `Bearer ${token}`, accept: 'application/json' },
        });
        await res.body?.cancel();
        if (!res.ok)
          throw new ClassifiedError(classifyStatus(res.status), `cloudflare answered ${res.status}`, {
            status: res.status,
          });
      },
    );
  try {
    await verify(`/accounts/${encodeURIComponent(accountId)}/tokens/verify`);
  } catch (err) {
    const status = err instanceof ClassifiedError ? err.status : undefined;
    if (status !== 401 && status !== 403 && status !== 404) throw err;
    await verify('/user/tokens/verify');
  }
};

export interface CredentialRouteDeps {
  /** The secret store, ideally the EnvFirstSecretStore main.ts builds. */
  secrets: SecretStore;
  /** Where environment overrides are read from (process.env in main.ts). */
  env: Record<string, string | undefined>;
  registry: ModelRegistry;
  /** The setup tester: one tiny real call with the key. */
  tester: ProviderTester;
  serviceCheck?: ServiceCheck;
  cloudflareCheck?: CloudflareCheck;
  /** RunPod through the Controller; absent when there is no Controller. */
  runpod?:
    | {
        connect(key: string, owner: OwnerAction): Promise<unknown>;
        disconnect(owner: OwnerAction): Promise<unknown>;
      }
    | undefined;
  /** CR1: the Anthropic key's monthly-credit setting, as saved (gateway/credit.ts). */
  planCredit?: () => PlanCredit | null;
  /** A credential changed: drop anything cached with the old value. */
  onChange?: (id: CredentialId) => void | Promise<void>;
}

const sanitise = (text: string | undefined, value: string) =>
  text && value ? text.split(value).join('[hidden]') : text;

/** Rethrow anything raised while checking, with the value scrubbed out of every field. */
function scrubbed(err: unknown, value: string, name: string): AncileError {
  if (err instanceof AncileError) {
    const detail = sanitise(err.detail, value);
    return new AncileError({
      code: err.code,
      title: sanitise(err.title, value) ?? err.title,
      hint: sanitise(err.hint, value) ?? err.hint,
      status: err.status,
      retryable: err.retryable,
      errorClass: err.errorClass,
      ...(detail !== undefined && { detail }),
    });
  }
  return checkFailed(name, sanitise(err instanceof Error ? err.message : String(err), value));
}

function checkFailed(name: string, detail?: string): AncileError {
  return new AncileError({
    code: 'credentials.check_failed',
    title: `Couldn't reach ${name} to check it`,
    hint: 'Check your connection, then try again. Nothing was saved.',
    status: 502,
    retryable: true,
    errorClass: 'transient',
    ...(detail && { detail: detail.slice(0, 300) }),
  });
}

function rejected(name: string, what: string, where: string): AncileError {
  return new AncileError({
    code: 'credentials.rejected',
    title: `${name} rejected the ${what}`,
    hint: `Check you copied all of it and that it is still active, or make a new one at ${where}. Nothing was saved.`,
    status: 502,
    errorClass: 'permanent',
  });
}

function fromEnvironment(d: Definition): AncileError {
  return new AncileError({
    code: 'credentials.from_environment',
    title: `${d.name} is set in the environment`,
    hint: `Change or remove ${d.env} where NVX Ancile is started (usually the .env file), then restart it.`,
    status: 409,
    errorClass: 'permanent',
  });
}

/** Keys that are not model keys but say whose they are by their start. */
const OTHER_KEY_SHAPES: [prefix: string, owner: CredentialId][] = [
  ['rpa_', 'runpod'],
  ['hf_', 'huggingface'],
  ['github_pat_', 'github'],
  ['ghp_', 'github'],
];

/** Whose key this is from its shape alone, when the shape belongs to one service. */
function keyOwner(value: string): { id: string; name: string } | null {
  const key = value.trim();
  const other = OTHER_KEY_SHAPES.find(([prefix]) => key.startsWith(prefix))?.[1];
  if (other) return { id: other, name: CREDENTIALS[other].name };
  const shape = recogniseKey(key);
  return shape?.confirmed
    ? { id: shape.provider, name: knownProfile(shape.provider)?.name ?? shape.provider }
    : null;
}

export const GIT_REMOTE =
  /^(https?:\/\/[^\s]+|ssh:\/\/[^\s]+|git:\/\/[^\s]+|[\w.-]+@[\w.-]+:[^\s]+|file:\/\/[^\s]+)$/;

export function credentialRoutes(deps: CredentialRouteDeps) {
  const r = new Hono<AppEnv>();
  const { secrets, env, registry } = deps;
  const serviceCheck = deps.serviceCheck ?? liveServiceCheck;
  const cloudflareCheck = deps.cloudflareCheck ?? liveCloudflareCheck;

  const definition = (raw: string): [CredentialId, Definition] => {
    const id = CredentialId.safeParse(raw);
    if (!id.success)
      throw new AncileError({
        code: 'credentials.unknown',
        title: 'There is no key by that name',
        hint: 'Pick one from Settings → Models → Accounts and keys.',
        status: 404,
        errorClass: 'permanent',
      });
    return [id.data, CREDENTIALS[id.data]];
  };

  const statusOf = async (id: CredentialId, saved: Set<string>): Promise<CredentialStatus> => {
    const d = CREDENTIALS[id];
    const envValue = env[d.env]?.trim() || undefined;
    const value = envValue ?? (saved.has(d.secret) ? await secrets.get(d.secret) : undefined);
    const unavailable = id === 'runpod' && !deps.runpod;
    const profile = d.check === 'provider' ? knownProfile(id) : undefined;
    return {
      id,
      set: !!value,
      last4: last4(value),
      source: envValue ? 'environment' : value ? 'saved' : null,
      env_var: d.env,
      check: d.check,
      available: !unavailable,
      unavailable_reason: unavailable ? 'Compute is not set up on this install (no Controller).' : null,
      ...(id === 'cloudflare' && {
        account_id: value ? ((await secrets.get(CLOUDFLARE_ACCOUNT_SECRET)) ?? null) : null,
      }),
      ...(id === 'anthropic' && {
        workspace_id: value ? ((await secrets.get(ANTHROPIC_WORKSPACE_SECRET)) ?? null) : null,
        plan_credit: value ? (deps.planCredit?.() ?? null) : null,
      }),
      ...(profile?.regionSecret && {
        region: value ? ((await secrets.get(profile.regionSecret)) ?? null) : null,
        region_env_var: profile.regionSecret,
      }),
    };
  };

  const list = async (): Promise<CredentialStatus[]> => {
    const saved = new Set(await secrets.names());
    return Promise.all(CredentialId.options.map((id) => statusOf(id, saved)));
  };

  const changed = async (id: CredentialId) => {
    await registry.refresh();
    await deps.onChange?.(id);
  };

  r.get('/credentials', async (c) => c.json({ items: await list() }));

  // What the Cockpit needs to list model providers without hard-coding them (PV3, PV1).
  r.get('/providers', (c) => c.json({ items: PROFILES.map(providerInfo) } as ProviderInfoList));

  r.put('/credentials/:id', async (c) => {
    const [id, d] = definition(c.req.param('id'));
    const me = ownerOf(c, 'A key can only be saved by you.');
    if (env[d.env]?.trim()) throw fromEnvironment(d);
    const { value, workspace_id, region: askedRegion, account_id } = await body(c, SaveCredentialRequest);
    const wasSet = (await secrets.names()).includes(d.secret);
    // A key pasted into the wrong row says so, before it is sent anywhere.
    const owner = d.check === 'format' ? null : keyOwner(value);
    if (owner && owner.id !== id)
      throw new AncileError({
        code: 'credentials.invalid',
        title: `That key is for ${owner.name}, not ${d.name}`,
        hint: `Paste a ${d.name} key here, or add this one under ${owner.name}. Nothing was saved.`,
        status: 400,
        errorClass: 'permanent',
      });
    let notOffered: { id: string; display_name: string }[] = [];

    try {
      if (d.check === 'provider') {
        const provider = id as ProviderId;
        const profile = knownProfile(provider);
        // The key's own shape can tell it is for another provider, or cannot send a message (an admin key).
        const shape = recogniseKey(value, provider);
        if (shape?.confirmed && shape.provider !== provider)
          throw new AncileError({
            code: 'credentials.invalid',
            title: `That key is for ${knownProfile(shape.provider)?.name ?? shape.provider}, not ${d.name}`,
            hint: `Paste a ${d.name} key here, or add this one under ${knownProfile(shape.provider)?.name ?? shape.provider}. Nothing was saved.`,
            status: 400,
            errorClass: 'permanent',
          });
        if (shape && !shape.usable)
          throw new AncileError({
            code: 'credentials.invalid',
            title: `That is an ${shape.kind} key, which cannot send messages`,
            hint: `Make a normal API key at ${profile?.docsUrl ?? "the provider's site"} and paste that. Nothing was saved.`,
            status: 400,
            errorClass: 'permanent',
          });
        const region = profile ? regionFrom(profile, askedRegion) : undefined;
        // Any Anthropic key not scoped to a workspace needs one, whatever its prefix (audit 25 Nov: a typed ID was
        // dropped for keys not starting sk-ant-usr-, so Anthropic's "workspace needed" came back on every save).
        // A personal key is asked for it before any call; any other key gets the field after Anthropic asks.
        const personal = provider === 'anthropic' && isPersonalAnthropicKey(value);
        const workspaceId = provider === 'anthropic' ? workspace_id?.trim() || undefined : undefined;
        if (personal && !workspaceId) throw workspaceNeeded();
        const candidates = modelsOf(registry, provider);
        const byPrice = [...candidates].sort((a, b) => a.price.input_per_mtok - b.price.input_per_mtok);
        const cheapest = byPrice[0];
        let tested: Awaited<ReturnType<typeof deps.tester>>;
        try {
          tested = await deps.tester({
            provider,
            key: value,
            ...(workspaceId && { workspaceId }),
            ...(region && { region }),
            ...(cheapest && { model: cheapest, models: byPrice }),
          });
        } catch (err) {
          throw testFailed(provider, err, value, region);
        }
        await secrets.set(d.secret, value, me);
        if (profile) await saveRegion(secrets, profile, region, me);
        if (provider === 'anthropic') {
          if (workspaceId) await secrets.set(ANTHROPIC_WORKSPACE_SECRET, workspaceId, me);
          else await secrets.delete(ANTHROPIC_WORKSPACE_SECRET, me);
        }
        // A first key switches its provider's models on, as setup does; a
        // replacement leaves your choices alone.
        // Models its own list does not offer to this key stay off, and the answer says which.
        const split = offeredBy(candidates, tested.offered);
        notOffered = split.missing.map((m) => ({ id: m.id, display_name: m.display_name }));
        const on = switchedOnByKey(registry, provider, split.offered);
        if (!wasSet && on.length) await registry.setEnabled(Object.fromEntries(on.map((m) => [m.id, true])));
      } else if (d.check === 'controller') {
        if (!deps.runpod)
          throw new AncileError({
            code: 'credentials.unavailable',
            title: 'Compute is not set up here',
            hint: 'RunPod is managed by the Controller. Start NVX Ancile with CONTROLLER_URL set, then add the key.',
            status: 503,
            errorClass: 'permanent',
          });
        await deps.runpod.connect(value, me); // the Controller checks it with RunPod, then it is saved
      } else if (id === 'cloudflare') {
        if (!account_id)
          throw new AncileError({
            code: 'credentials.invalid',
            title: 'Cloudflare also needs your account ID',
            hint: 'Open the Workers AI page in the Cloudflare dashboard, choose Use REST API and copy the account ID. Nothing was saved.',
            status: 400,
            errorClass: 'permanent',
          });
        try {
          await cloudflareCheck(value, account_id);
        } catch (err) {
          const status = err instanceof ClassifiedError ? err.status : undefined;
          if (status === 400 || status === 401 || status === 403 || status === 404)
            throw rejected(
              'Cloudflare',
              'token',
              'dash.cloudflare.com/profile/api-tokens (use the Workers AI template)',
            );
          throw err;
        }
        await secrets.set(d.secret, value, me);
        await secrets.set(CLOUDFLARE_ACCOUNT_SECRET, account_id, me);
      } else if (d.check === 'service') {
        const service = id as 'huggingface' | 'github';
        try {
          await serviceCheck(service, value);
        } catch (err) {
          const status = err instanceof ClassifiedError ? err.status : undefined;
          if (status === 401 || status === 403)
            throw service === 'github'
              ? rejected('GitHub', 'token', 'github.com/settings/tokens')
              : rejected('Hugging Face', 'token', 'huggingface.co/settings/tokens');
          throw err;
        }
        await secrets.set(d.secret, value, me);
      } else if (id !== 'memory_remote') {
        if (/\s/.test(value) || value.length < 16)
          throw new AncileError({
            code: 'credentials.invalid',
            title: `That doesn't look like a ${d.name} key`,
            hint: 'Paste the whole key, with no spaces. Nothing was saved.',
            status: 400,
            errorClass: 'permanent',
          });
        await secrets.set(d.secret, value, me);
      } else {
        if (!GIT_REMOTE.test(value))
          throw new AncileError({
            code: 'credentials.invalid',
            title: "That doesn't look like a git remote",
            hint: 'Use an address git can push to, such as git@github.com:you/memory.git or https://github.com/you/memory.git.',
            status: 400,
            errorClass: 'permanent',
          });
        await secrets.set(d.secret, value, me);
      }
    } catch (err) {
      throw scrubbed(err, value, d.name);
    }

    await changed(id);
    const saved = await statusOf(id, new Set(await secrets.names()));
    return c.json(notOffered.length ? { ...saved, not_offered: notOffered } : saved);
  });

  r.delete('/credentials/:id', async (c) => {
    const [id, d] = definition(c.req.param('id'));
    const me = ownerOf(c, 'A key can only be removed by you.');
    if (env[d.env]?.trim()) throw fromEnvironment(d);
    if (d.check === 'controller' && deps.runpod) await deps.runpod.disconnect(me);
    else await secrets.delete(d.secret, me);
    if (id === 'anthropic') await secrets.delete(ANTHROPIC_WORKSPACE_SECRET, me);
    if (id === 'cloudflare') await secrets.delete(CLOUDFLARE_ACCOUNT_SECRET, me);
    const gone = d.check === 'provider' ? knownProfile(id)?.regionSecret : null;
    if (gone) await secrets.delete(gone, me);
    await changed(id);
    return c.json(await statusOf(id, new Set(await secrets.names())));
  });

  return r;
}
