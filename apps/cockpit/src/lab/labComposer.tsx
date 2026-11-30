/**
 * ------------------------------------------------------------------
 *  Title    |  The lab composer
 *  Ref      |  LB46 · ROADMAP LB4, LB6 · docs/lab.md · contracts/lab46.contract.ts
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  What the composer of a coding thread (one that is
 *           |  linked to a repository, has run in the lab, or carries
 *           |  a Claude Code session) does beyond sending text:
 *           |    Plan | Build   the switch; on a Claude Code thread it
 *           |                  is Claude Code's own plan mode
 *           |    @             offers the repository's files, fuzzy;
 *           |                  the path goes into the text
 *           |    !command      asks, runs once you say yes, and its
 *           |                  output goes with the next message
 *           |    /name         a command file: the prompt it makes is
 *           |                  shown before it is sent
 *  How      |  One hook, called once by Composer.tsx, which hands it
 *           |  the text and what it needs of the composer (clearing the
 *           |  draft, sending) and takes back `node` (drawn above the
 *           |  textarea), `files` (extra rows for the @ menu) and the
 *           |  four small calls the composer makes at the right moment:
 *           |  pickFile, bang, named and take. A thread that is not a
 *           |  coding thread gets nothing: no request but the mode, no
 *           |  row, and `!` and `/name` are plain text as before.
 *  Note     |  Every decision stays in Core. The ask for a `!` command
 *           |  is Core's answer, shown here; a yes is sent with the
 *           |  command and decided again there.
 * ------------------------------------------------------------------
 */

import type { LabCommandExpansion, LabCommandList, LabMode } from '@nvx/contracts';
import { keepPreviousData, useMutation, useQuery } from '@tanstack/react-query';
import { type Dispatch, type SetStateAction, useEffect, useMemo, useRef, useState } from 'react';
import { queryClient } from '../lib/query';
import { notify } from '../state/notify';
import { useUi } from '../state/ui';
import type { Mention } from '../thread/Composer';
import {
  getCommands,
  getExpansion,
  getFiles,
  getMode,
  labKey,
  outputBlock,
  postShell,
  problem,
  putMode,
  readCommandLine,
  trustCommands,
} from './composerApi';
import {
  type BangAsk,
  BangAskRow,
  type BangOutput,
  CommandChips,
  CommandPreview,
  CommandTrustDialog,
  OutputChips,
  PlanBuildSwitch,
} from './LabStrip';

export interface LabLater {
  clearDraft: () => void;
  send: (value?: string, how?: { plain?: boolean }) => Promise<void> | void;
}

const AT = /(?:^|\s)@([^\s@]*)$/;
const NAME_ONLY = /^\/([a-z0-9_-]*)$/;
const NO_FILES: Mention[] = [];

export function useLabComposer(
  threadId: string,
  text: string,
  setText: Dispatch<SetStateAction<string>>,
  claudeCode: boolean,
  later: () => LabLater,
) {
  const demo = useUi((s) => s.demo);
  const real = threadId.startsWith('thr_') && !demo;
  const modeQ = useQuery({
    queryKey: labKey.mode(threadId),
    queryFn: () => getMode(threadId),
    enabled: real,
    staleTime: 30_000,
  });
  const showSwitch = modeQ.data?.coding === true;
  /** The lab's own additions (`@`, `!`, `/name`): a coding thread that is not a Claude Code one. */
  const lab = showSwitch && !claudeCode;

  const [ask, setAsk] = useState<BangAsk | null>(null);
  const [busy, setBusy] = useState(false);
  const [outputs, setOutputs] = useState<BangOutput[]>([]);
  const [preview, setPreview] = useState<{ expansion: LabCommandExpansion; repoName: string | null } | null>(
    null,
  );
  const [trustAsk, setTrustAsk] = useState<{
    list: LabCommandList;
    again: { name: string; args: string };
  } | null>(null);
  const [sending, setSending] = useState(false);
  const pending = useRef(0);
  const outputId = useRef(0);

  const change = useMutation({
    mutationFn: (mode: LabMode) => putMode(threadId, mode),
    onSuccess: (s) => queryClient.setQueryData(labKey.mode(threadId), s),
    onError: (e) => notify({ level: 'error', ...problem(e) }),
  });

  // The `@` menu: files of the repository, fuzzy matched by Core.
  const atQ = lab ? (AT.exec(text)?.[1] ?? null) : null;
  const filesQ = useQuery({
    queryKey: labKey.files(threadId, atQ ?? ''),
    queryFn: () => getFiles(threadId, atQ ?? ''),
    enabled: atQ !== null,
    staleTime: 5_000,
    placeholderData: keepPreviousData,
  });
  // The same list until the query or the files change, so the composer's menu is not rebuilt on every keystroke.
  const files: Mention[] = useMemo(
    () =>
      atQ === null
        ? NO_FILES
        : (filesQ.data?.items ?? [])
            .slice(0, 8)
            .map((f) => ({ kind: 'file' as const, id: f.path, label: f.path })),
    [atQ, filesQ.data],
  );

  // Command files, listed once `/` is typed.
  const prefix = lab ? (NAME_ONLY.exec(text)?.[1] ?? null) : null;
  const listQ = useQuery({
    queryKey: labKey.commands(threadId),
    queryFn: () => getCommands(threadId),
    enabled: prefix !== null,
    staleTime: 10_000,
  });
  const chips = useMemo(
    () => (prefix === null ? [] : (listQ.data?.items ?? []).filter((c) => c.name.startsWith(prefix))),
    [prefix, listQ.data],
  );

  // Output waits for the message it goes with; it goes when the draft is cleared by a send.
  useEffect(() => {
    if (text === '' && pending.current > 0) {
      pending.current = 0;
      setOutputs([]);
    }
  }, [text]);

  const pickFile = (path: string) =>
    setText((t) => t.replace(/(^|\s)@[^\s@]*$/, `$1@${/\s/.test(path) ? `"${path}"` : path} `));

  /** A line starting with `!`: Core decides it on its real text; a yes is the person's, here. */
  const run = async (command: string, confirm: boolean) => {
    setBusy(true);
    try {
      const r = await postShell(threadId, command, confirm);
      if (r.state === 'asks') {
        setAsk({ command: r.command, tier: r.tier, why: r.why });
        return;
      }
      setAsk(null);
      setOutputs((o) => [
        ...o,
        {
          id: ++outputId.current,
          command: r.command,
          output: r.output,
          exit_code: r.exit_code,
          truncated: r.truncated,
        },
      ]);
      later().clearDraft();
    } catch (e) {
      setAsk(null);
      notify({ level: 'error', ...problem(e) });
    } finally {
      setBusy(false);
    }
  };

  const bang = async (value: string): Promise<boolean> => {
    if (!lab || !value.startsWith('!')) return false;
    const command = value.slice(1).trim();
    if (!command) {
      notify({ level: 'info', title: 'Type a command after !', body: 'For example: !npm test' });
      return true;
    }
    await run(command, false);
    return true;
  };

  const openCommand = async (name: string, args: string, list: LabCommandList): Promise<void> => {
    const c = list.items.find((x) => x.name === name);
    if (c?.source === 'repo' && !c.trusted) {
      setTrustAsk({ list, again: { name, args } });
      return;
    }
    try {
      setPreview({ expansion: await getExpansion(threadId, name, args), repoName: list.repo?.name ?? null });
    } catch (e) {
      const p = problem(e);
      if (p.code === 'lab.command_untrusted') setTrustAsk({ list, again: { name, args } });
      else notify({ level: 'error', title: p.title, body: p.hint });
    }
  };

  /** `/name args` for a command file. False: it is not one, and the composer says so as it always did. */
  const named = async (value: string): Promise<boolean> => {
    if (!lab) return false;
    const line = readCommandLine(value);
    if (!line) return false;
    const list = await queryClient
      .fetchQuery({
        queryKey: labKey.commands(threadId),
        queryFn: () => getCommands(threadId),
        staleTime: 10_000,
      })
      .catch(() => null);
    if (!list?.items.some((c) => c.name === line.name)) return false;
    await openCommand(line.name, line.args, list);
    return true;
  };

  const take = (value: string): string => {
    if (!outputs.length) return value;
    pending.current = outputs.length;
    return `${value}\n\n${outputs.map(outputBlock).join('\n\n')}`;
  };

  const trust = useMutation({
    mutationFn: (a: { hash: string }) => trustCommands(threadId, a.hash),
    onError: (e) => notify({ level: 'error', ...problem(e) }),
  });

  const node =
    showSwitch || ask || outputs.length || chips.length ? (
      <div className="lab-strip" data-lab={lab || undefined}>
        {lab && chips.length ? (
          <CommandChips
            items={chips}
            onPick={(c) => {
              setText(`/${c.name} `);
            }}
          />
        ) : null}
        {ask ? (
          <BangAskRow
            ask={ask}
            busy={busy}
            onRun={() => void run(ask.command, true)}
            onCancel={() => setAsk(null)}
          />
        ) : null}
        <OutputChips items={outputs} onRemove={(i) => setOutputs((o) => o.filter((_, j) => j !== i))} />
        {showSwitch && modeQ.data ? (
          <PlanBuildSwitch
            state={modeQ.data}
            disabled={change.isPending}
            onChange={(m) => change.mutate(m)}
          />
        ) : null}
        {preview ? (
          <CommandPreview
            expansion={preview.expansion}
            repoName={preview.repoName}
            sending={sending}
            onCancel={() => setPreview(null)}
            onSend={() => {
              setSending(true);
              void Promise.resolve(later().send(preview.expansion.prompt, { plain: true })).finally(() => {
                setSending(false);
                setPreview(null);
              });
            }}
          />
        ) : null}
        {trustAsk ? (
          <CommandTrustDialog
            trust={trustAsk.list.trust}
            repoName={trustAsk.list.repo?.name ?? null}
            busy={trust.isPending}
            onCancel={() => setTrustAsk(null)}
            onTrust={() => {
              const t = trustAsk;
              if (!t.list.trust.hash) return;
              trust.mutate(
                { hash: t.list.trust.hash },
                {
                  onSuccess: async () => {
                    setTrustAsk(null);
                    const fresh = await queryClient.fetchQuery({
                      queryKey: labKey.commands(threadId),
                      queryFn: () => getCommands(threadId),
                      staleTime: 0,
                    });
                    await openCommand(t.again.name, t.again.args, fresh);
                  },
                },
              );
            }}
          />
        ) : null}
      </div>
    ) : null;

  return [{ node, pickFile, bang, named, take }, files] as const;
}
