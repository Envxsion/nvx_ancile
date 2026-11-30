/**
 * ------------------------------------------------------------------
 *  Title    |  Engine cards: data
 *  Ref      |  packages/contracts/src/engines.ts · docs/engines.md (Engines over ACP)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  What Settings › Models › Engines and the model picker
 *           |  ask Core about the engines driven over the Agent Client
 *           |  Protocol: the cards, a fresh check, "Use anyway", the
 *           |  engine's own sign-in, and install at the pinned version.
 *  How      |  React Query over /api/v1/engines. Every change answers
 *           |  with the new cards, which replace the cached list.
 *  Note     |  NVX Ancile never handles an engine's sign-in. Core starts
 *           |  it and the engine finishes it; this file only learns
 *           |  whether it worked.
 * ------------------------------------------------------------------
 */

import type {
  CredentialId,
  EngineCard,
  EngineCardList,
  EngineInstallResult,
  EngineSignInResult,
} from '@nvx/contracts';
import { useQuery } from '@tanstack/react-query';
import { api } from '../lib/api';
import { queryClient } from '../lib/query';
import type { ModelView } from '../lib/types';
import { reportFailure } from '../ops/common';
import { notify } from '../state/notify';
import { useUi } from '../state/ui';
import { useTerminalUi } from '../terminal/store';

export const ENGINE_CARD_KEYS = { cards: ['engines', 'cards'] as const };

export function useEngineCards() {
  const demo = useUi((s) => s.demo);
  return useQuery({
    queryKey: ENGINE_CARD_KEYS.cards,
    queryFn: () => api.get<EngineCardList>('/engines/cards').then((r) => r.items),
    enabled: !demo,
    staleTime: 30_000,
    retry: false,
    // EH1b: while a sign-in runs in the terminal, look every two seconds, so the card says how it ended.
    // EH1f: and while a runtime downloads, so the bytes so far and how it ended show.
    refetchInterval: (q) =>
      (q.state.data ?? []).some((c) => c.signing_in || c.runtime?.state === 'fetching') ? 2000 : false,
  });
}

/** EH1b: bring up the terminal on a sign-in's tab (the dock mounts on first open). */
export function showSignInTab(terminalId: string | null): void {
  const ui = useTerminalUi.getState();
  ui.setOpen(true);
  if (terminalId) ui.setActive(terminalId);
}

/** An engine as the model chip and picker hold a model: it answers when its card is ready. */
export function engineModelView(c: EngineCard): ModelView {
  return {
    id: c.model_id,
    name: c.name,
    provider: 'engine',
    hue: 'chalk',
    via: 'direct',
    contextWindow: 0,
    status: c.state === 'ready' ? 'ready' : 'unavailable',
    local: false,
    sendsPrompts: 'cloud',
  };
}

const keep = (items: EngineCard[]) => queryClient.setQueryData(ENGINE_CARD_KEYS.cards, items);

/** Look again: installed? which version? Also lifts a pause. */
export async function checkEngine(id: string): Promise<void> {
  try {
    keep((await api.post<EngineCardList>(`/engines/${id}/check`)).items);
  } catch (error) {
    reportFailure(error, 'Checking the engine');
  }
}

/** "Use anyway", or the one-time confirmation. The person has read the maker's words first. */
export async function acceptEngineTerms(id: string): Promise<boolean> {
  try {
    keep((await api.post<EngineCardList>(`/engines/${id}/terms`, { accept: true })).items);
    return true;
  } catch (error) {
    reportFailure(error, 'Saving your choice');
    return false;
  }
}

/**
 * GH1d: "Use my stored key for this tool". Choose one of the keys saved in Settings for this engine, or null for none
 * (the default). Only the key's id travels, never a value; Core reads the key itself when the engine starts.
 */
export async function chooseEngineKey(id: string, key: CredentialId | null): Promise<boolean> {
  try {
    keep((await api.post<EngineCardList>(`/engines/${id}/key`, { key })).items);
    return true;
  } catch (error) {
    reportFailure(error, 'Saving your choice');
    return false;
  }
}

/**
 * GH1f: the same choice for an engine that uses several providers (goose, OpenCode): the saved keys ticked, in the order
 * ticked; an empty list turns it off (the default). Only the keys' ids travel, never a value.
 */
export async function chooseEngineKeys(id: string, keys: CredentialId[]): Promise<boolean> {
  try {
    keep((await api.post<EngineCardList>(`/engines/${id}/key`, { keys })).items);
    return true;
  } catch (error) {
    reportFailure(error, 'Saving your choice');
    return false;
  }
}

/** Start the engine's own sign-in. Returns what Core says: done, a command to run in a terminal, or started. */
/**
 * EH1d: the Cockpit is open on another computer than Core (not this machine's own address), so a sign-in page
 * opened by Core would not be in front of the person: ask for a sign-in by code on any device instead.
 */
export function remoteCockpit(
  host: string = typeof location === 'undefined' ? 'localhost' : location.hostname,
): boolean {
  return !/^(localhost|127(\.\d{1,3}){3}|\[?::1\]?|tauri\.localhost)$/i.test(host);
}

export async function signInToEngine(id: string): Promise<EngineSignInResult | null> {
  try {
    const r = await api.post<EngineSignInResult>(
      `/engines/${id}/sign-in${remoteCockpit() ? '?device=1' : ''}`,
    );
    // The engine's own sign-in runs in a tab of the terminal: show it, so the person can type there.
    if (r.status === 'in_terminal') showSignInTab(r.terminal_id ?? null);
    await checkEngine(id);
    return r;
  } catch (error) {
    reportFailure(error, 'Starting the sign-in');
    return null;
  }
}

/**
 * EH1f: fetch the engine's SDK runtime into NVX Ancile's data folder (the card said how big it is first). Core fetches
 * in the background; the card shows the bytes so far and how it ended.
 */
export async function fetchEngineRuntime(id: string): Promise<boolean> {
  try {
    keep((await api.post<EngineCardList>(`/engines/${id}/runtime`)).items);
    return true;
  } catch (error) {
    reportFailure(error, 'Fetching the runtime');
    return false;
  }
}

/** EH1f: delete the fetched runtime from NVX Ancile's data folder; the engine runs over ACP again. */
export async function removeEngineRuntime(id: string): Promise<boolean> {
  try {
    keep((await api.del<EngineCardList>(`/engines/${id}/runtime`)).items);
    return true;
  } catch (error) {
    reportFailure(error, 'Removing the runtime');
    return false;
  }
}

/** Install the pinned version by the maker's own method. */
export async function installEngine(id: string): Promise<boolean> {
  try {
    const r = await api.post<EngineInstallResult>(`/engines/${id}/install`);
    notify({ level: 'success', title: r.note });
    await checkEngine(id);
    return true;
  } catch (error) {
    reportFailure(error, 'Installing the engine');
    return false;
  }
}
