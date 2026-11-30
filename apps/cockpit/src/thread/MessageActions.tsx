/**
 * ------------------------------------------------------------------
 *  Title    |  Message actions
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Three actions on hover and on focus, and one More menu
 *           |  for the rest (fact-check, sources, receipt, beam, note,
 *           |  bookmark, regenerate with another model, the ways to
 *           |  copy, delete). Your own message: edit, copy, branch. An
 *           |  answer: copy, regenerate, branch (thread/messageMore.ts).
 *  How      |  The bar shows on hover, on keyboard focus anywhere in the
 *           |  message, and for the selected message on a screen with
 *           |  no hover (thread.css). The selected message owns the
 *           |  thread-scope keys, so `b` branches whatever you are
 *           |  looking at, and every action keeps its key with the
 *           |  menu closed. Tooltips and menu rows read the keymap.
 *  Note     |  Regenerate, edit, copy and fact-check are live. Branch
 *           |  here opens the thread at this message, ready for the
 *           |  first message on the new branch; Delete asks with the
 *           |  size of what goes, and can be undone.
 * ------------------------------------------------------------------
 */

import { Bar, IconButton } from '@nvx/aperture';
import type { CompareResponse } from '@nvx/contracts';
import { useContext, useState } from 'react';
import { useBinding } from '../keys/dispatch';
import type { CopyFormat } from '../lib/answerText';
import { ApiCallError, api } from '../lib/api';
import { branchHere } from '../lib/branching';
import { keys, useModels } from '../lib/data';
import { openExport } from '../lib/exportStore';
import { startFactcheck } from '../lib/factcheck';
import { partsText } from '../lib/mappers';
import { saveAnswerAsNote } from '../lib/notebooks';
import { queryClient } from '../lib/query';
import { previewRewind, rewindFilesTo } from '../lib/rewind';
import { toggleBookmark, useBookmarks } from '../lib/tags';
import { regenerate, runInLab } from '../lib/turns';
import type { MessageView, ThreadView } from '../lib/types';
import { messageTarget, useRegisterMessageMenu } from '../menus/bindings/message';
import { cloudBlockedFor } from '../menus/help';
import { openBeam } from '../pro/beam';
import { markWorkedWell } from '../skills/api';
import { notify } from '../state/notify';
import { usePrefs } from '../state/prefs';
import { useSelectionCheck } from '../state/selectionCheck';
import { useUi } from '../state/ui';
import { askDelete } from '../tree/store';
import { ConfirmDialog } from '../ui/Confirm';
import { Icon, type IconName } from '../ui/Icon';
import { DropMenu, type MenuEntry } from '../ui/Menu';
import { Tip } from '../ui/primitives';
import { useUndoFlow } from '../undo/useUndoFlow';
import { regenerateRoute, routeAgain, useFlowList, useFlowVersions } from './flowActions';
import { moreEntries, primaryOf } from './messageMore';
import { QuestionNavContext } from './questions';
import { rewindCopy } from './rewindCopy';

export interface Action {
  id: string;
  binding: string;
  label: string;
  icon: IconName;
  roles: MessageView['role'][];
}

export const MESSAGE_ACTIONS: Action[] = [
  {
    id: 'branch',
    binding: 'message.branch',
    label: 'Branch from here',
    icon: 'branch',
    roles: ['user', 'assistant'],
  },
  {
    id: 'factcheck',
    binding: 'message.factcheck',
    label: 'Fact-check',
    icon: 'factcheck',
    roles: ['assistant'],
  },
  { id: 'cite', binding: 'message.cite', label: 'Show sources', icon: 'cite', roles: ['assistant'] },
  {
    id: 'why',
    binding: 'message.why',
    label: 'Open the receipt for this answer',
    icon: 'why',
    roles: ['assistant'],
  },
  { id: 'edit', binding: 'message.edit', label: 'Edit', icon: 'edit', roles: ['user'] },
  { id: 'lab', binding: 'message.lab', label: 'Run in the lab', icon: 'node', roles: ['user'] },
  // Several models answer the question (an answer's question, for an answer) as its new versions.
  {
    id: 'beam',
    binding: 'message.beam',
    label: 'Beam this question',
    icon: 'compare',
    roles: ['user', 'assistant'],
  },
  { id: 'copy', binding: 'message.copy', label: 'Copy', icon: 'copy', roles: ['user', 'assistant'] },
  { id: 'note', binding: 'message.note', label: 'Save as note', icon: 'note', roles: ['assistant'] },
  // W2: a way back to this answer from Ctrl+K. Not the note above: it makes no note.
  {
    id: 'bookmark',
    binding: 'message.bookmark',
    label: 'Bookmark this answer',
    icon: 'bookmark',
    roles: ['assistant'],
  },
  {
    id: 'regenerate',
    binding: 'message.regenerate',
    label: 'Regenerate',
    icon: 'regenerate',
    roles: ['assistant'],
  },
  {
    id: 'model',
    binding: 'model.switch',
    label: 'Regenerate with another model',
    icon: 'model',
    roles: ['assistant'],
  },
  {
    id: 'delete',
    binding: 'message.delete',
    label: 'Delete from here',
    icon: 'trash',
    roles: ['user', 'assistant'],
  },
];

/** Copy for the developer menu, with the same words as Copy. */
async function copyDev(text: string, what: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    notify({ level: 'success', title: `Copied ${what}` });
  } catch {
    notify({ level: 'warn', title: 'Clipboard is blocked', body: 'Select the text and copy it by hand.' });
  }
}

/** Settings → Reading and writing: ids and the raw message, one menu away. */
export function devEntries(m: MessageView): MenuEntry[] {
  return [
    { kind: 'label', label: 'Developer details' },
    { label: 'Copy message id', icon: 'hash', onSelect: () => void copyDev(m.id, 'the message id') },
    ...(m.runId
      ? [
          {
            label: 'Copy run id',
            icon: 'hash' as const,
            onSelect: () => void copyDev(m.runId ?? '', 'the run id'),
          },
        ]
      : []),
    {
      label: 'Copy raw JSON',
      icon: 'copyDebug',
      onSelect: () => void copyDev(JSON.stringify(m, null, 2), 'the raw JSON'),
    },
  ];
}

function plainText(m: MessageView): string {
  if (m.parts) return partsText(m.parts);
  return m.blocks
    .map((b) =>
      b.kind === 'h'
        ? b.text
        : b.kind === 'p'
          ? b.spans.map((s) => s.text).join('')
          : b.items.map((i) => `- ${i.map((s) => s.text).join('')}`).join('\n'),
    )
    .join('\n\n');
}

/** AN1: copy an answer in the form chosen last (Markdown until you choose another). */
async function copyAs(m: MessageView, pick?: CopyFormat): Promise<void> {
  const lib = await import('../lib/answerText');
  const format = pick ?? lib.lastCopyFormat();
  if (pick) lib.rememberCopyFormat(pick);
  const ok = await lib.copyAnswer({ text: plainText(m), citations: lib.citationsOf(m) }, format);
  if (ok) {
    const word = lib.COPY_FORMATS.find((f) => f.id === format)?.label ?? 'Markdown';
    notify({
      level: 'success',
      title: m.role === 'assistant' ? `Copied as ${word.toLowerCase()}` : 'Copied',
    });
  } else {
    notify({ level: 'warn', title: 'Clipboard is blocked', body: 'Select the text and copy it by hand.' });
  }
}

const COPY_FORMS: { id: CopyFormat; label: string }[] = [
  { id: 'markdown', label: 'Copy as Markdown' },
  { id: 'plain', label: 'Copy as plain text' },
  { id: 'rich', label: 'Copy as rich text' },
  { id: 'sources', label: 'Copy with sources' },
];

/** What lives with Copy in More: the four forms, Compare, Export for the whole thread, and the way back. */
function copyMenu(m: MessageView, threadId: string, rewind?: () => void, goBack?: () => void): MenuEntry[] {
  const forms = COPY_FORMS;
  return [
    // LB5: everything the agents did to this computer's files since this message, put back (Redo is in the toast).
    ...(goBack
      ? [
          { label: 'Go back to here', icon: 'undo' as const, onSelect: goBack },
          { kind: 'separator' as const },
        ]
      : []),
    // SB16: a Claude Code prompt is a checkpoint; its files can go back to how they were then.
    ...(rewind
      ? [
          { label: 'Rewind files to here', icon: 'undo' as const, onSelect: rewind },
          { kind: 'separator' as const },
        ]
      : []),
    ...(m.role === 'assistant'
      ? [
          {
            kind: 'sub' as const,
            label: 'Copy as',
            icon: 'copyAs' as const,
            items: forms.map((f) => ({ label: f.label, onSelect: () => void copyAs(m, f.id) })),
          },
          { kind: 'separator' as const },
        ]
      : []),
    {
      label: 'Compare with a standard',
      icon: 'factcheck' as const,
      onSelect: () => void compareWithStandard(m.id),
    },
    // M13a: the same kind of work going well twice proposes a skill (Memory › Skills). Quiet: it lives in this menu.
    ...(m.role === 'assistant' && m.runId && m.status === 'complete' && threadId.startsWith('thr_')
      ? [
          {
            label: 'This worked well',
            icon: 'check' as const,
            onSelect: () => void markWorkedWell(m.runId as string),
          },
        ]
      : []),
    { label: 'Export this thread', icon: 'download' as const, onSelect: () => openExport(threadId) },
  ];
}

/** Your work against a standard learned from an example: a short list of differences and edits. */
async function compareWithStandard(messageId: string): Promise<void> {
  try {
    const r = await api.post<CompareResponse>('/memory/compare', { message_id: messageId });
    const edits = r.suggestions.map((s) => `- ${s}`).join('\n');
    notify({
      id: `compare-${messageId}`,
      level: 'info',
      title: `Compared with ${r.standard.path.replace(/^STANDARDS\//, '').replace(/\.md$/, '')}'s standard`,
      body: `${r.summary}${edits ? `\n\n${edits}` : ''}`,
    });
  } catch (e) {
    notify({
      level: 'warn',
      title: e instanceof ApiCallError ? e.body.error.title : 'The comparison did not run',
      ...(e instanceof ApiCallError && { body: e.body.error.hint }),
    });
  }
}

export function MessageActions({
  message,
  threadId,
  visible,
  armed = visible,
  onEdit,
}: {
  message: MessageView;
  threadId: string;
  visible: boolean;
  /** Whether the single-key shortcuts act on this message. Hover shows the bar; only selection arms the keys. */
  armed?: boolean;
  onEdit?: () => void;
}) {
  const demo = useUi((s) => s.demo);
  const developer = usePrefs((s) => s.prefs.advanced.developer);
  const openDrawer = useUi((s) => s.openDrawer);
  const openPalette = useUi((s) => s.openPalette);

  const marks = useBookmarks('', {
    thread: threadId,
    enabled: !demo && message.role === 'assistant' && threadId.startsWith('thr_'),
  });
  const mark = marks.data?.find((b) => b.message_id === message.id);

  // SB16: "Rewind files to here" on one of your prompts in a Claude Code thread. It lists the files first.
  const [rewind, setRewind] = useState<string[] | null>(null);
  const canRewind =
    !demo &&
    message.role === 'user' &&
    !!message.parts &&
    !!queryClient.getQueryData<ThreadView>(keys.thread(threadId))?.claudeCode;
  const askRewind = async () => {
    const files = await previewRewind(threadId, message.id);
    if (!files) return;
    if (!files.length)
      return notify({
        level: 'info',
        title: 'Nothing to put back',
        body: 'The files are as they were at this prompt.',
      });
    setRewind(files);
  };

  const undoFlow = useUndoFlow();
  const canGoBack = !demo && message.role === 'user' && !!message.parts && threadId.startsWith('thr_');

  const run = async (id: string) => {
    switch (id) {
      case 'bookmark':
        if (demo || !message.parts)
          return notify({
            level: 'info',
            title: 'Bookmarks need Core running',
            body: 'Start NVX Ancile, then bookmark the answer.',
          });
        return void toggleBookmark(threadId, message.id, mark);
      case 'copy':
        return void copyAs(message);
      case 'cite':
        return openDrawer('sources');
      case 'why':
        return useUi.getState().showReceipt(message.id);
      case 'note': {
        const nb = queryClient.getQueryData<ThreadView>(keys.thread(threadId))?.notebookId;
        if (demo || !nb)
          return notify({
            level: 'info',
            title: 'Notes live in notebooks',
            body: 'Move this thread into a notebook (right-click it in the sidebar), then save the answer.',
          });
        return void saveAnswerAsNote(message.id, nb);
      }
      case 'factcheck':
        if (demo || !message.parts) return openDrawer('evidence');
        {
          // Words are highlighted in this answer: F checks them, not the whole answer.
          const hl = useSelectionCheck.getState().toolbar;
          if (hl?.messageId === message.id) return useSelectionCheck.getState().openCard(hl);
        }
        return startFactcheck(message.id);
      case 'model':
        // The picker is the menu on the button; the shortcut opens the
        // model switcher, which changes the thread (it asks if a flow answers).
        return openPalette('models');
      case 'regenerate':
        if (demo || !message.parts) break;
        // A flow answer is answered again by the flow, deciding afresh.
        if (flow) return regenerateRoute(threadId, message.id, 'again');
        return regenerate(threadId, message);
      case 'edit':
        if (demo || !message.parts || !onEdit) break;
        return onEdit();
      case 'lab':
        if (demo || !message.parts) break;
        return runInLab(threadId, message);
      case 'beam': {
        if (demo || !message.parts) break;
        const thread = queryClient.getQueryData<ThreadView>(keys.thread(threadId));
        const question =
          message.role === 'user' ? message : thread?.messages.find((x) => x.id === message.parentId);
        if (question?.role !== 'user')
          return notify({ level: 'info', title: 'There is no question above this answer to beam' });
        return openBeam({
          threadId,
          notebookId: thread?.notebookId ?? null,
          parentId: question.parentId,
          questionId: question.id,
          text: plainText(question),
        });
      }
      case 'branch':
        if (demo || !message.parts) break;
        return void branchHere(threadId, message.id, {
          previousHead:
            queryClient.getQueryData<ThreadView>(keys.thread(threadId))?.messages.at(-1)?.id ?? null,
        });
      case 'delete':
        if (demo || !message.parts) break;
        return void askDelete(threadId, message.id);
      default:
        break;
    }
    switch (id) {
      case 'regenerate':
      case 'edit':
      case 'lab':
      case 'beam':
      case 'branch':
      case 'delete':
        return notify({
          level: 'info',
          title: 'Not available on demo data',
          body: 'Start NVX Ancile to work with real threads.',
        });
      default:
        return notify({
          level: 'info',
          title: `${MESSAGE_ACTIONS.find((a) => a.id === id)?.label ?? 'That action'} isn't available yet`,
        });
    }
  };

  const flow = message.role === 'assistant' ? message.provenance?.flow : undefined;
  const models = useModels().data;

  // The message's one menu (menus/): built from this bar's own handlers, asked for by the message.
  const questionNav = useContext(QuestionNavContext);
  useRegisterMessageMenu(message.id, () =>
    messageTarget({
      id: message.id,
      role: message.role,
      answering: message.status === 'streaming' || message.status === 'pending',
      demo: demo || !message.parts,
      runId: message.runId ?? null,
      developer,
      cloudBlocked: cloudBlockedFor(threadId),
      run: (id) => void run(id),
      copyForms: COPY_FORMS,
      copyAs: (f) => void copyAs(message, f as CopyFormat),
      models: (models ?? []).slice(0, 20).map((m) => ({
        label: m.name,
        ...(demo || !message.parts ? { disabled: 'Not available on demo data.' } : {}),
        run: () => void regenerate(threadId, message, m.id),
      })),
      compareWithStandard: () => void compareWithStandard(message.id),
      exportThread: () => openExport(threadId),
      quote: () =>
        void import('../lib/selectionActions').then((m) => m.quoteInReply(threadId, plainText(message))),
      copyId: () => void copyDev(message.id, 'the message id'),
      copyRunId: () => void copyDev(message.runId ?? '', 'the run id'),
      copyJson: () => void copyDev(JSON.stringify(message, null, 2), 'the raw JSON'),
      ...(questionNav ? { questions: questionNav } : {}),
    }),
  );

  /** Regenerate this reply with one model: it answers alone, without any flow. */
  const modelMenu: MenuEntry[] = [
    {
      kind: 'label',
      label: flow ? `Answers alone, without ${flow.name}` : 'Answer this again with',
    },
    // Only models that can answer now: useModels() offers no other (lib/data.ts, pickable).
    ...(models ?? []).slice(0, 20).map((m) => ({
      label: m.name,
      disabled: demo || !message.parts,
      onSelect: () => void regenerate(threadId, message, m.id),
    })),
  ];
  const flows = useFlowList(!!flow && visible).data;
  const versions = useFlowVersions(flow?.flow_id, !!flow && visible).data;

  /** For a flow answer, Regenerate is a split: same route, decide again, or another flow. */
  const routeMenu: MenuEntry[] = flow
    ? [
        { kind: 'label', label: `Answered by ${flow.name}, version ${flow.version}` },
        {
          label: 'Same route',
          icon: 'regenerate',
          onSelect: () => void regenerateRoute(threadId, message.id, 'same'),
        },
        {
          label: 'Route again',
          icon: 'branch',
          keys: 'r',
          onSelect: () => void regenerateRoute(threadId, message.id, 'again'),
        },
        {
          kind: 'sub',
          label: 'Route again with',
          icon: 'tree',
          items: [
            ...(versions ?? [])
              .filter((v) => v.version !== flow.version)
              .slice(0, 8)
              .map((v) => ({
                label: `${flow.name}, version ${v.version}${v.message ? `: ${v.message}` : ''}`,
                onSelect: () =>
                  void routeAgain(threadId, message.id, { flowId: flow.flow_id, version: v.version }),
              })),
            ...((versions ?? []).length > 1 ? [{ kind: 'separator' as const }] : []),
            ...(flows ?? [])
              .filter((f) => f.id !== flow.flow_id)
              .slice(0, 12)
              .map((f) => ({
                label: f.name,
                onSelect: () => void routeAgain(threadId, message.id, { flowId: f.id }),
              })),
            ...(!flows?.length && !(versions ?? []).length
              ? [{ label: 'No other flows yet', disabled: true, onSelect: () => undefined }]
              : []),
          ],
        },
      ]
    : [];

  const available = MESSAGE_ACTIONS.filter((a) => a.roles.includes(message.role));
  for (const a of MESSAGE_ACTIONS) {
    // Hooks run for every action so the hook order never changes; disabled ones do nothing.
    // biome-ignore lint/correctness/useHookAtTopLevel: fixed-length list, stable order
    useBinding(
      a.binding,
      () => void run(a.id),
      armed && a.roles.includes(message.role) && a.binding !== 'model.switch',
    );
  }

  const bar = primaryOf(message.role, MESSAGE_ACTIONS);
  const more = moreEntries({
    role: message.role,
    actions: available,
    run: (id) => void run(id),
    bookmarked: !!mark,
    models: modelMenu,
    copy: copyMenu(
      message,
      threadId,
      canRewind ? () => void askRewind() : undefined,
      canGoBack ? () => void undoFlow.start({ kind: 'message', messageId: message.id, threadId }) : undefined,
    ),
    developer: developer ? devEntries(message) : [],
  });

  return (
    <Bar className="msg__actions" data-visible={visible || undefined} label="Message actions">
      {bar.map((a) =>
        a.id === 'regenerate' && flow ? (
          <DropMenu
            key={a.id}
            items={routeMenu}
            trigger={
              <IconButton
                type="button"
                size="sm"
                label="Regenerate: same route, route again, or another flow"
              >
                <Icon name="regenerate" size={14} />
              </IconButton>
            }
          />
        ) : (
          <Tip key={a.id} label={a.label} binding={a.binding}>
            <IconButton
              type="button"
              size="sm"
              label={a.label}
              tip={false}
              data-tour={a.id === 'branch' ? 'branch-here' : undefined}
              onClick={() => void run(a.id)}
            >
              <Icon name={a.icon} size={14} />
            </IconButton>
          </Tip>
        ),
      )}
      <DropMenu
        items={more}
        trigger={
          <IconButton type="button" size="sm" label="More actions">
            <Icon name="more" size={14} />
          </IconButton>
        }
      />
      {undoFlow.dialog}
      {rewind ? (
        <ConfirmDialog
          copy={rewindCopy(rewind)}
          onConfirm={() => void rewindFilesTo(threadId, message.id)}
          onClose={() => setRewind(null)}
        />
      ) : null}
    </Bar>
  );
}
