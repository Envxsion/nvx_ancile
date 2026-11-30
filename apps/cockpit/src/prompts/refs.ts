/**
 * ------------------------------------------------------------------
 *  Title    |  Saved prompts as "/" commands
 *  Ref      |  W3 · thread/slash.ts · contracts/prompts.ts (slashName)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Turn the prompts a notebook sees into entries the
 *           |  composer's "/" menu can offer beside its own commands,
 *           |  each with a name to type, a one-line hint and the
 *           |  variables it will ask for.
 *  How      |  `promptRefs` is pure: a prompt's name becomes its
 *           |  command (slashName), and a name that is already taken
 *           |  gets a number. thread/slash.ts passes the built-in
 *           |  commands' names as taken, so a command always keeps
 *           |  its name and typing one means one thing. `useSlashEnv` is
 *           |  everything the composer's command list is made from (the
 *           |  notebook's prompts, read only once a "/" is typed, so an
 *           |  idle composer asks Core for nothing, and what choosing one
 *           |  does), kept here so the composer itself grows by no line:
 *           |  a prompt with no blanks goes into the message box as it
 *           |  is, one with blanks opens its form first (text typed after
 *           |  the command fills the first blank).
 * ------------------------------------------------------------------
 */

import { type SavedPrompt, slashName } from '@nvx/contracts';
import { useCallback, useMemo } from 'react';
import { openEditor } from '../editors/store';
import type { SlashEnv } from '../thread/slash';
import { usePrompts } from './api';

export interface PromptRef {
  id: string;
  name: string;
  /** What is typed after "/": lower case words joined by hyphens. */
  slash: string;
  body: string;
  variables: string[];
  /** One line for the menu. */
  hint: string;
}

/** The first line of a prompt with its blanks shown as typed, cut to fit a menu row. */
export function hintOf(body: string): string {
  const line = body.split('\n').find((l) => l.trim()) ?? '';
  const t = line.trim().replace(/\s+/g, ' ');
  return t.length > 70 ? `${t.slice(0, 69).trimEnd()}…` : t;
}

/**
 * The prompts as commands. `taken` are the command names already in use (without the slash); a clash gets
 * "-2", "-3"…, so the built-in command always keeps its name.
 */
export function promptRefs(
  prompts: readonly SavedPrompt[],
  taken: ReadonlySet<string> = new Set(),
): PromptRef[] {
  const used = new Set(taken);
  const out: PromptRef[] = [];
  for (const p of prompts) {
    if (p.kind !== 'prompt') continue;
    const base = slashName(p.name);
    let slash = base;
    for (let n = 2; used.has(slash); n++) slash = `${base}-${n}`;
    used.add(slash);
    out.push({ id: p.id, name: p.name, slash, body: p.body, variables: p.variables, hint: hintOf(p.body) });
  }
  return out;
}

const NONE: readonly PromptRef[] = [];

/** The notebook's prompts as commands, read once a "/" has been typed. */
export function usePromptRefs(notebookId: string | null, wanted: boolean): readonly PromptRef[] {
  const q = usePrompts(notebookId, { enabled: wanted });
  return useMemo(() => (q.data ? promptRefs(q.data) : NONE), [q.data]);
}

/** Choosing a saved prompt: its text goes into the message box, after a form for its blanks. Nothing is sent. */
export function putPromptIn(prompt: PromptRef, arg: string, insert: (text: string) => void): void {
  if (prompt.variables.length) openEditor({ kind: 'prompt-use', prompt, first: arg, onDone: insert });
  else insert(prompt.body);
}

/** What the composer's "/" command list is made from: where it is, the notebook's prompts, and what choosing one does. */
export function useSlashEnv(
  notebookId: string | null,
  realThread: boolean,
  offline: boolean,
  effort: boolean,
  wantsSlash: boolean,
  insert: (text: string) => void,
): SlashEnv {
  const prompts = usePromptRefs(notebookId, wantsSlash);
  const use = useCallback((p: PromptRef, arg: string) => putPromptIn(p, arg, insert), [insert]);
  return useMemo(
    () => ({
      notebook: !!notebookId,
      thread: realThread,
      offline,
      dev: import.meta.env.DEV,
      effort,
      prompts,
      use,
    }),
    [notebookId, realThread, offline, effort, prompts, use],
  );
}
