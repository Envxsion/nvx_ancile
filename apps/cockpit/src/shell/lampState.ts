/**
 * ------------------------------------------------------------------
 *  Title    |  Lamps: what is lit, and why
 *  Ref      |  PX1 · DESIGN §13.14
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Five small lamps beside the clock say, at a glance,
 *           |  what NVX Ancile is doing that you might want to know:
 *           |  an agent running, a cloud model in use, the network in
 *           |  use, a microphone or camera in use, a private notebook
 *           |  held. This file decides which are lit and says why.
 *  How      |  Pure: lampsOf(input) returns only the lit lamps, in a
 *           |  fixed order, each with the words for its tooltip and
 *           |  its screen-reader label. A lamp that is dark is not
 *           |  there at all (QU1: nothing is drawn for a thing that is
 *           |  not happening).
 *  Note     |  A cloud model in use also lights the network lamp: a
 *           |  cloud model is the network.
 * ------------------------------------------------------------------
 */

export const LAMP_IDS = ['agent', 'cloud', 'network', 'microphone', 'camera', 'private'] as const;
export type LampId = (typeof LAMP_IDS)[number];

export interface LampInput {
  /** Agents, research runs and Claude Code sessions that are running now. */
  agentsRunning: number;
  /** The model a running turn uses is not on this computer or a node of yours. */
  cloudModel: string | null;
  /** Another feature has the network open (deviceUse). */
  network: number;
  microphone: number;
  camera: number;
  /** The notebook or thread in view is private. */
  privateHeld: boolean;
}

/** The one word a lamp wears in the status bar, so no glyph there stands alone (CC1). */
export const LAMP_WORD: Record<LampId, string> = {
  agent: 'Agent',
  cloud: 'Cloud model',
  network: 'Network',
  microphone: 'Microphone',
  camera: 'Camera',
  private: 'Private',
};

export interface Lamp {
  id: LampId;
  /** The tooltip, one sentence. */
  tip: string;
  /** The screen-reader label. */
  label: string;
}

const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);

/** Providers whose models run on this computer, or on a node the person owns. */
const NOT_CLOUD = new Set(['ollama', 'lmstudio', 'llamacpp', 'llama.cpp', 'vllm', 'local', 'fastembed']);

/** Whether a model is reached over the internet. A node of yours (via the Controller) is not. */
export function isCloudModel(m: { provider: string; via?: string } | null | undefined): boolean {
  if (!m) return false;
  if (m.via === 'controller') return false;
  return !NOT_CLOUD.has(m.provider.toLowerCase());
}

export function lampsOf(i: LampInput): Lamp[] {
  const out: Lamp[] = [];
  if (i.agentsRunning > 0)
    out.push({
      id: 'agent',
      tip: `${i.agentsRunning} ${plural(i.agentsRunning, 'agent is', 'agents are')} running`,
      label: `${i.agentsRunning} ${plural(i.agentsRunning, 'agent', 'agents')} running`,
    });
  if (i.cloudModel)
    out.push({
      id: 'cloud',
      tip: `A cloud model is answering: ${i.cloudModel}`,
      label: `Cloud model in use: ${i.cloudModel}`,
    });
  if (i.network > 0 || i.cloudModel)
    out.push({
      id: 'network',
      tip: 'NVX Ancile is using the network',
      label: 'Network in use',
    });
  if (i.microphone > 0)
    out.push({ id: 'microphone', tip: 'The microphone is in use', label: 'Microphone in use' });
  if (i.camera > 0) out.push({ id: 'camera', tip: 'The camera is in use', label: 'Camera in use' });
  if (i.privateHeld)
    out.push({
      id: 'private',
      tip: 'A private notebook is open: it stays on this computer',
      label: 'Private notebook held',
    });
  return out;
}
