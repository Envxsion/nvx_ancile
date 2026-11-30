/**
 * ------------------------------------------------------------------
 *  Title    |  Is it on this computer or my own network?
 *  Ref      |  docs/scopes.md · docs/privacy.md · docs/errors.md (scope.remote_ollama)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  The one rule for "this model's prompts stay on this
 *           |  computer or a network I run": private and kept-local
 *           |  notebooks use only models that pass it, for chat and
 *           |  for embeddings alike.
 *  How      |  isLocalEndpoint reads a URL's host and never asks DNS:
 *           |  localhost, loopback, the private IPv4 ranges (10/8,
 *           |  172.16/12, 192.168/16), link-local, Tailscale's
 *           |  100.64/10, IPv6 loopback, unique-local (fc00::/7) and
 *           |  link-local (fe80::/10) addresses, and *.local, *.lan and
 *           |  *.home.arpa names. Anything else, or anything that does
 *           |  not parse, is remote. That is the address half only.
 *           |  localness decides per MODEL: an address is necessary,
 *           |  never sufficient. fake, local (fastembed) and a
 *           |  Controller node on your network are local; a rented node
 *           |  never is; Ollama, LM Studio and vLLM are local when their
 *           |  address is, except an Ollama cloud model (a -cloud or
 *           |  :cloud name, or details that name a remote host); any
 *           |  other endpoint is cloud until its owner declares
 *           |  sends_prompts: this_network, and then its address must be
 *           |  local too.
 *  Note     |  Ollama's address is OLLAMA_BASE_URL, set once at start
 *           |  (setOllamaEndpoint) or given per call. A model's own
 *           |  base_url wins, as it does when the call is made. A relay
 *           |  (OmniRoute, LiteLLM) on localhost forwards prompts to
 *           |  clouds, which is why an address alone proves nothing.
 * ------------------------------------------------------------------
 */

import type { ModelConfig, NotLocalReason } from '@nvx/contracts';
import { knownProfile } from '../gateway/profiles';

/** Where Ollama is asked when nothing says otherwise. */
export const DEFAULT_OLLAMA_URL = 'http://localhost:11434';

let configuredOllamaUrl = DEFAULT_OLLAMA_URL;

/** Set once at start from OLLAMA_BASE_URL; every isLocalModel call then knows where Ollama is. */
export function setOllamaEndpoint(url: string | undefined | null): void {
  configuredOllamaUrl = url?.trim() ? url.trim() : DEFAULT_OLLAMA_URL;
}

export const ollamaEndpoint = (): string => configuredOllamaUrl;

const NAMES = /^[a-z0-9-]+\.(local|lan|home\.arpa)$/;

function v4Local(a: number, b: number): boolean {
  return (
    a === 127 ||
    a === 10 ||
    a === 0 ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 169 && b === 254) ||
    (a === 100 && b >= 64 && b <= 127)
  );
}

/** Eight 16-bit groups of an IPv6 literal (no brackets), or null when it does not parse. */
function groupsOf(host: string): number[] | null {
  const zone = host.indexOf('%');
  const h = zone >= 0 ? host.slice(0, zone) : host;
  const halves = h.split('::');
  if (halves.length > 2) return null;
  const parse = (s: string): number[] | null => {
    if (!s) return [];
    const out: number[] = [];
    for (const g of s.split(':')) {
      if (!/^[0-9a-f]{1,4}$/.test(g)) return null;
      out.push(Number.parseInt(g, 16));
    }
    return out;
  };
  const head = parse(halves[0] ?? '');
  const tail = halves.length === 2 ? parse(halves[1] ?? '') : [];
  if (!head || !tail) return null;
  if (halves.length === 1) return head.length === 8 ? head : null;
  const fill = 8 - head.length - tail.length;
  return fill < 1 ? null : [...head, ...Array<number>(fill).fill(0), ...tail];
}

function v6Local(host: string): boolean {
  const g = groupsOf(host);
  if (!g) return false;
  const [g0 = 0, g1 = 0, g2 = 0, g3 = 0, g4 = 0, g5 = 0, g6 = 0, g7 = 0] = g;
  const zeros = (g0 | g1 | g2 | g3 | g4) === 0;
  if (zeros && g5 === 0 && g6 === 0 && (g7 === 1 || g7 === 0)) return true; // ::1 and ::
  if ((g0 & 0xfe00) === 0xfc00) return true; // fc00::/7 unique local
  if ((g0 & 0xffc0) === 0xfe80) return true; // fe80::/10 link-local
  if (zeros && g5 === 0xffff) return v4Local(g6 >> 8, g6 & 0xff); // ::ffff:a.b.c.d
  return false;
}

/**
 * Is this URL on this computer or a network you run? Reads the host as written and never resolves
 * a name, so a name that merely points at a private address does not pass. A URL that does not
 * parse is remote.
 */
export function isLocalEndpoint(url: string | undefined | null): boolean {
  if (!url) return false;
  let host: string;
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return false;
  }
  if (host.endsWith('.')) host = host.slice(0, -1);
  if (host === 'localhost' || host.endsWith('.localhost')) return true;
  if (host.startsWith('[') && host.endsWith(']')) return v6Local(host.slice(1, -1));
  const quad = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (quad) {
    const o = quad.slice(1).map(Number) as [number, number, number, number];
    return o.every((n) => n <= 255) && v4Local(o[0], o[1]);
  }
  return NAMES.test(host);
}

/** The parts of a model that decide whether it is local. */
export type LocalnessModel = Pick<ModelConfig, 'provider' | 'via' | 'base_url' | 'runs_on'> &
  Partial<Pick<ModelConfig, 'id' | 'provider_model' | 'sends_prompts'>>;

const ALWAYS_LOCAL = new Set(['local', 'fake', 'node']);

/** Ollama served directly (not through the Controller): its address decides. */
export const isOllamaDirect = (m: Pick<ModelConfig, 'provider' | 'via'>): boolean =>
  m.provider === 'ollama' && m.via !== 'controller';

/**
 * A runtime that runs models on the machine it is installed on: Ollama, LM Studio and vLLM (one
 * provider profile, gateway/profiles.ts, which also answers to `lmstudio`, `lm-studio` and `vllm`).
 * Such a runtime counts as local when its address is. An OpenAI-compatible endpoint that is none of
 * these might be a relay, and is never local until its owner says where it sends prompts.
 */
export const isLocalRuntimeKind = (provider: string): boolean => knownProfile(provider)?.id === 'ollama';

/**
 * Ollama serves some models from its own servers through the daemon on this computer: a name ending
 * `-cloud` or `:cloud` (gpt-oss:120b-cloud). Its model details say the same with `remote_host` or
 * `remote_model`; discovery carries those through as `sends_prompts: 'cloud'`.
 * TODO(phase-5): read the details for models named in models.yaml too; today only discovered models carry them.
 */
const CLOUD_NAME = /[-:]cloud$/i;

function servedByOllama(m: LocalnessModel): boolean {
  if (m.provider === 'ollama' || m.id?.startsWith('ollama/')) return true;
  if (!m.base_url) return false;
  try {
    return new URL(m.base_url).port === '11434';
  } catch {
    return false;
  }
}

/** An Ollama model that Ollama runs on its own servers, so its prompts leave this computer. */
export const isOllamaCloudModel = (m: LocalnessModel): boolean =>
  servedByOllama(m) &&
  (m.sends_prompts === 'cloud' || CLOUD_NAME.test(m.provider_model ?? '') || CLOUD_NAME.test(m.id ?? ''));

/** The verdict on one model: whether its prompts stay here and, when they do not, a reason a refusal can name. */
export interface Localness {
  local: boolean;
  /** Set only when there is something more useful to say than "only local models answer here". */
  notLocal?: NotLocalReason;
}

/**
 * Do this model's prompts stay on this computer or a network you run? Local is proven per model,
 * never inferred from an address alone: a relay on localhost or the LAN (OmniRoute, LiteLLM, any
 * gateway) forwards prompts to clouds, and Ollama serves its hosted models through the local daemon.
 *
 * - A GPU node you run, the fastembed models and the offline test model are local; a node rented from
 *   a provider (a RunPod pod) is not.
 * - Ollama, LM Studio and vLLM are local when the address they are reached at is (the model's own
 *   base_url, else `ollamaUrl`, else the address set at start), except an Ollama cloud model.
 * - Anything else with an address is cloud, unless its owner declared `sends_prompts: 'this_network'`
 *   and the address is on this computer or your network. Both are needed: the address is necessary,
 *   not sufficient. A provider with no address of its own (Anthropic, OpenAI, OpenRouter) is cloud.
 */
export function localness(m: LocalnessModel, opts: { ollamaUrl?: string | undefined } = {}): Localness {
  if (m.runs_on === 'rented') return { local: false };
  const ollama = isOllamaDirect(m);
  if (ollama || (isLocalRuntimeKind(m.provider) && m.via !== 'controller')) {
    if (ollama && isOllamaCloudModel(m)) return { local: false, notLocal: 'ollama_cloud' };
    // LM Studio and vLLM have no cloud models of their own: `cloud` here is the person's word.
    if (!ollama && m.sends_prompts === 'cloud') return { local: false, notLocal: 'unproven_local' };
    const address =
      m.base_url ?? (ollama ? (opts.ollamaUrl ?? configuredOllamaUrl) : knownProfile(m.provider)?.baseUrl);
    if (isLocalEndpoint(address)) return { local: true };
    return ollama ? { local: false, notLocal: 'remote_ollama' } : { local: false };
  }
  if (ALWAYS_LOCAL.has(m.provider) || m.via === 'controller') return { local: true };
  // Not a known local runtime: an OpenAI-compatible endpoint, or a provider reached through its own address.
  if (isOllamaCloudModel(m)) return { local: false, notLocal: 'ollama_cloud' };
  if (m.sends_prompts === 'this_network' && isLocalEndpoint(m.base_url)) return { local: true };
  // A local address that nobody has vouched for could be a relay; the person can fix it by saying where it sends prompts.
  return isLocalEndpoint(m.base_url) ? { local: false, notLocal: 'unproven_local' } : { local: false };
}

/** The one rule, as a yes or no (see `localness`). Chat, embeddings and every other "may this leave the machine" ask it. */
export const isLocalModel = (m: LocalnessModel, opts: { ollamaUrl?: string | undefined } = {}): boolean =>
  localness(m, opts).local;

/** An Ollama model whose address is not on this computer or your network: the reason a private notebook refuses it. */
export const isRemoteOllama = (m: LocalnessModel, opts: { ollamaUrl?: string | undefined } = {}): boolean =>
  localness(m, opts).notLocal === 'remote_ollama';
