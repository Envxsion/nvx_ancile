/**
 * ------------------------------------------------------------------
 *  Title    |  The action registry
 *  Ref      |  CX1 · IB1 §8 and §9
 *  ID       |  contracts
 * ------------------------------------------------------------------
 *  Purpose  |  Every action an object's menu can offer, declared
 *           |  once: its words, icon, the kinds of object it applies
 *           |  to, its group, when it shows disabled and why, its
 *           |  shortcut, how risky it is, how it is undone, its tier
 *           |  and whether it is safety-class. The menus, and later
 *           |  the palette and the keymap, read this and nothing else.
 *  How      |  Plain data. `when` is data too, not a function: an
 *           |  action `applies` while all its facts are true (it is not
 *           |  shown otherwise) and is shown disabled, with the reason
 *           |  beside the fact, while a `needs` fact is false. The
 *           |  Cockpit works out the facts from the object's state.
 *           |  An action for a feature that does not exist yet is
 *           |  `planned: true`: it is declared so nothing is forgotten
 *           |  and never rendered; the build that makes it work flips
 *           |  that one field. `checkRegistry()` is the test: an action
 *           |  with no kind, a quick row that names a missing action, a
 *           |  safety-class action that can be hidden, and the like.
 *  Note     |  Risk classes are IB1 §8's: read, write, spend, send,
 *           |  delete, privileged. K3 later adds typed arguments over
 *           |  the same entries (this is the first form of its command
 *           |  registry). Pins ("Yours", Pro) are pins.ts.
 * ------------------------------------------------------------------
 */

import { z } from 'zod';
import { SPLIT_ACTIONS } from './actions-split';
/** The objects that have a menu. `tile` and `tab` do not exist yet: their menus are planned. */
export const OBJECT_KINDS = [
  'thread',
  'notebook',
  'message',
  'selection',
  'source',
  'note',
  'memory',
  'model',
  'flow',
  'flowNode',
  'run',
  'approval',
  'file',
  'citation',
  'image',
  'artifact',
  'step',
  'branchNode',
  'bar',
  'space',
  'notification',
  'tile',
  'tab',
] as const;
export const ObjectKind = z.enum(OBJECT_KINDS);
export type ObjectKind = z.infer<typeof ObjectKind>;

/** Top to bottom, as CX1 §1 fixes them. Destructive is last and separated. */
export const ACTION_GROUPS = ['act', 'ask', 'organise', 'share', 'settings', 'destructive'] as const;
export const ActionGroup = z.enum(ACTION_GROUPS);
export type ActionGroup = z.infer<typeof ActionGroup>;

/** IB1 §8. `privileged`: approvals, grants, permissions, privacy, licence, billing, accounts. */
export const RiskClass = z.enum(['read', 'write', 'spend', 'send', 'delete', 'privileged']);
export type RiskClass = z.infer<typeof RiskClass>;

/**
 * How a mistake is taken back. `toggle`: do it again. `toast`: a ten-second Undo, not a confirm dialog.
 * `typed`: typed confirmation, only when nothing can bring it back. `none`: nothing to take back.
 */
export const UndoKind = z.enum(['none', 'toggle', 'toast', 'typed']);
export type UndoKind = z.infer<typeof UndoKind>;

/** What the Cockpit can say is true of an object now. The only inputs to `applies`, `needs` and `now`. */
export const FACTS = [
  'idle', // nothing is answering in it
  'answering', // a model is still answering
  'waiting', // a request is waiting for you
  'interrupted', // a run stopped part-way
  'stalled', // a run has made no progress for longer than its kind is given
  'live', // a run that has not finished
  'failed', // it could not be read or run
  'busy', // being read or embedded now
  'pinned',
  'inNotebook',
  'hasNotebooks',
  'fromClaudeCode',
  'cloudBlocked', // a private notebook with a cloud model: nothing may leave
  'user', // a message that is yours
  'assistant', // a message that is a model's
  'demo', // sample data: nothing is real
  'editable',
  'developer',
  'hasRunId',
  'hasVersions',
  'urlSource',
  'fileSource',
  'active', // a flow that is answering here
  'disabled', // a model that is turned off
  'custom',
  'tiered',
  'folder', // a notebook that has a project folder
  'several', // the menu is for more than one object
  'rememberable', // an approval that may be remembered (a critical one may not)
  'openrouter', // a model routed through OpenRouter
  'hasThread',
  'changed', // a cited passage that has changed since it was cited
  'versionKept', // the version a citation quoted is still kept
  'unread', // a notice you have not read yet
  'hasResult', // a tool or MCP step that has finished and has output to act on
  'alwaysIncluded', // a source marked Always include in its notebook
] as const;
export const Fact = z.enum(FACTS);
export type Fact = z.infer<typeof Fact>;

/** The reason shown when a cloud action is off in a private notebook (CX1 §5). */
export const CLOUD_OFF_REASON =
  'This notebook is private, so this would send text to a cloud model. Choose a model on this computer first.';

/** Shortcut text uses the keymap's notation: `mod+shift+k`, `f2`, `delete`. */
const Shortcut = z.union([z.string(), z.record(z.string(), z.string())]);

export const Action = z
  .object({
    id: z.string().regex(/^[a-z][a-z0-9]*(-[a-z0-9]+)*$/),
    /** Sentence case, says what happens. A menu may add a name to it ("Rename Main") but never reword it. */
    label: z.string().min(1),
    /** An icon from the Cockpit's set (`ui/Icon.tsx`); a test checks the name. */
    icon: z.string().min(1),
    kinds: z.array(ObjectKind).min(1),
    group: ActionGroup,
    /** Shown only while all of these are true. */
    applies: z.array(Fact).optional(),
    /** Shown disabled, with this reason, while the fact is false. */
    needs: z.array(z.object({ fact: Fact, reason: z.string().min(8) }).strict()).optional(),
    /** Its candidate for the "Now" slot: while the fact is true. At most two win, by local ranking. */
    now: Fact.optional(),
    /** While the fact is true the label reads this instead ("Unpin"). */
    toggle: z
      .object({ fact: Fact, label: z.string().min(1) })
      .strict()
      .optional(),
    /** One key for all kinds, or a key per kind. */
    shortcut: Shortcut.optional(),
    /** The keymap binding this mirrors, when it has one: using that key retires the teaching glow. */
    binding: z.union([z.string(), z.record(z.string(), z.string())]).optional(),
    risk: RiskClass,
    undo: UndoKind,
    tier: z.enum(['free', 'pro']),
    /** Approvals: can't be hidden, reordered or restyled, never ranked, never filtered away. */
    safety: z.boolean().optional(),
    /** Sends text to a cloud model: off, with a reason, in a private notebook. */
    cloud: z.boolean().optional(),
    /** Opens a one-level list of choices the object supplies ("Move to…", "Colour"). */
    choices: z.boolean().optional(),
    /** Also works on several objects at once: the menu for a chosen set shows only these, with a count. */
    many: z.boolean().optional(),
    /** Declared, not built: never rendered. The row that builds it is named in `by`. */
    planned: z.boolean().optional(),
    by: z.string().optional(),
  })
  .strict();
export type Action = z.infer<typeof Action>;

/** The words and the fixed quick row of each kind of object. */
export interface MenuKind {
  /** "Thread": the menu's name for assistive technology, and the header when several are chosen. */
  label: string;
  /** The plural for a count ("3 threads"). */
  plural: string;
  /** Up to four, fixed per object for muscle memory. Planned and absent ones are skipped. */
  quick: readonly string[];
  /** The row that holds the settings group when it has more than one item. */
  settings: string;
  /** Drawn only when this part of the app exists. */
  planned?: boolean;
}

export const NOW_MAX = 2;
export const QUICK_MAX = 4;
/** "At most about 12 rows below the quick row" (CX1 §1). */
export const ROWS_MAX = 12;

type Input = Omit<Action, 'tier' | 'risk' | 'undo'> & Partial<Pick<Action, 'tier' | 'risk' | 'undo'>>;

const a = <const I extends Input>(i: I): I & { tier: 'free' | 'pro'; risk: RiskClass; undo: UndoKind } => ({
  tier: 'free',
  risk: 'read',
  undo: 'none',
  ...i,
});

const NOT_WHILE_ANSWERING = (what: string) => [
  { fact: 'idle' as const, reason: `Can't ${what} while it's still answering.` },
];

/**
 * The actions. Order is the order inside a group. Live ones have a handler in the Cockpit
 * (`apps/cockpit/src/menus/`); `planned` ones never render.
 */
const DEFS = [
  // ---- Shared across kinds ------------------------------------------------------------------
  a({
    id: 'open',
    label: 'Open',
    icon: 'eye',
    kinds: [
      'thread',
      'notebook',
      'source',
      'note',
      'flow',
      'run',
      'citation',
      'image',
      'artifact',
      'file',
      'notification',
    ],
    group: 'act',
    shortcut: { thread: 'enter', notebook: 'enter', notification: 'enter' },
    binding: { notification: 'center.activate' },
  }),
  a({
    id: 'open-new-window',
    label: 'Open in a new window',
    icon: 'ext',
    kinds: ['thread', 'notebook'],
    group: 'act',
    shortcut: 'shift+enter',
  }),
  a({
    id: 'pin',
    label: 'Pin',
    icon: 'pin',
    kinds: ['thread', 'notebook', 'note'],
    group: 'organise',
    toggle: { fact: 'pinned', label: 'Unpin' },
    risk: 'write',
    undo: 'toggle',
  }),
  a({
    id: 'rename',
    label: 'Rename',
    icon: 'edit',
    kinds: ['thread', 'notebook', 'source'],
    group: 'organise',
    shortcut: { thread: 'f2' },
    risk: 'write',
    undo: 'toggle',
  }),
  a({
    id: 'copy',
    label: 'Copy',
    icon: 'copy',
    kinds: ['message', 'selection', 'note', 'memory', 'artifact'],
    group: 'share',
    shortcut: { message: 'c' },
    binding: { message: 'message.copy' },
  }),
  a({
    id: 'export',
    label: 'Export…',
    icon: 'download',
    kinds: ['thread', 'message'],
    group: 'share',
    many: true,
  }),

  // ---- Thread ----------------------------------------------------------------------------------
  a({
    id: 'answer-approval',
    label: 'Answer the approval',
    icon: 'gate',
    kinds: ['thread', 'run'],
    group: 'act',
    applies: ['waiting'],
    now: 'waiting',
  }),
  a({
    id: 'resume',
    label: 'Resume',
    icon: 'play',
    kinds: ['thread', 'run'],
    group: 'act',
    applies: ['interrupted'],
    now: 'interrupted',
    risk: 'spend',
    planned: true,
    by: 'RL1',
  }),
  a({ id: 'branch-tree', label: 'Branch tree', icon: 'tree', kinds: ['thread'], group: 'act' }),
  a({ id: 'copy-link', label: 'Copy link', icon: 'link', kinds: ['thread'], group: 'share' }),
  a({
    id: 'sync-claude-code',
    label: 'Sync from Claude Code',
    icon: 'regenerate',
    kinds: ['thread'],
    group: 'act',
    applies: ['fromClaudeCode'],
    risk: 'write',
  }),
  a({
    id: 'new-thread-like-this',
    label: 'New thread like this',
    icon: 'plus',
    kinds: ['thread'],
    group: 'act',
    risk: 'write',
    planned: true,
    by: 'CX1b',
  }),
  a({
    id: 'summarise-thread',
    label: 'Summarise this thread',
    icon: 'note',
    kinds: ['thread'],
    group: 'ask',
    risk: 'spend',
    cloud: true,
    planned: true,
    by: 'CX1b',
  }),
  a({
    id: 'hindsight',
    label: 'Run a hindsight pass',
    icon: 'evidence',
    kinds: ['thread'],
    group: 'ask',
    risk: 'spend',
  }),
  a({
    id: 'move-to',
    label: 'Move to…',
    icon: 'folder',
    kinds: ['thread', 'memory'],
    group: 'organise',
    choices: true,
    many: true,
    risk: 'write',
    undo: 'toggle',
    shortcut: { memory: 'm' },
  }),
  a({
    id: 'tag',
    label: 'Tag',
    icon: 'hash',
    kinds: ['thread', 'note'],
    group: 'organise',
    risk: 'write',
    planned: true,
    by: 'notes',
  }),
  a({
    id: 'copy-markdown',
    label: 'Copy as Markdown',
    icon: 'copy',
    kinds: ['thread', 'note'],
    group: 'share',
    planned: true,
    by: 'notes',
  }),
  a({
    id: 'thread-scope',
    label: 'Scope',
    icon: 'shield',
    kinds: ['thread', 'notebook'],
    group: 'settings',
    risk: 'privileged',
  }),
  a({
    id: 'instructions',
    label: 'Instructions and persona',
    icon: 'note',
    kinds: ['thread', 'notebook'],
    group: 'settings',
    risk: 'write',
  }),
  a({
    id: 'context-links',
    label: 'Context links',
    icon: 'join',
    kinds: ['thread', 'notebook'],
    group: 'settings',
    risk: 'write',
  }),
  a({
    id: 'context-packs',
    label: 'Context packs',
    icon: 'pack',
    kinds: ['thread', 'notebook'],
    group: 'settings',
    risk: 'write',
  }),
  a({
    id: 'model-and-effort',
    label: 'Model and effort',
    icon: 'model',
    kinds: ['thread'],
    group: 'settings',
    risk: 'write',
    planned: true,
    by: 'CX1b',
  }),
  a({
    id: 'thread-history',
    label: 'History',
    icon: 'clock',
    // TODO(phase-5): note (NK1) and file (RP1) join when their history exists.
    kinds: ['thread', 'source'],
    group: 'settings',
  }),
  a({
    id: 'archive',
    label: 'Archive',
    icon: 'archive',
    kinds: ['thread'],
    group: 'destructive',
    many: true,
    risk: 'write',
    undo: 'toast',
    shortcut: 'e',
  }),
  a({
    id: 'delete-thread',
    label: 'Delete',
    icon: 'trash',
    kinds: ['thread'],
    group: 'destructive',
    many: true,
    risk: 'delete',
    undo: 'toast',
    shortcut: 'delete',
  }),

  // ---- Notebook ---------------------------------------------------------------------------------
  a({
    id: 'new-thread',
    label: 'New thread',
    icon: 'plus',
    kinds: ['notebook', 'space'],
    group: 'act',
    risk: 'write',
    shortcut: 'n',
    binding: 'thread.quick',
  }),
  a({
    id: 'new-claude-code-thread',
    label: 'New Claude Code thread in a folder',
    icon: 'terminal',
    kinds: ['notebook'],
    group: 'act',
    applies: ['folder'],
    risk: 'spend',
  }),
  a({
    id: 'whats-new-here',
    label: 'What is new here?',
    icon: 'sparkle',
    kinds: ['notebook'],
    group: 'ask',
    risk: 'spend',
    cloud: true,
    planned: true,
    by: 'CX1b',
  }),
  a({
    id: 'colour',
    label: 'Colour',
    icon: 'paint',
    kinds: ['notebook'],
    group: 'organise',
    choices: true,
    risk: 'write',
    undo: 'toggle',
  }),
  a({
    id: 'merge-into',
    label: 'Merge a notebook into this one',
    icon: 'merge',
    kinds: ['notebook'],
    group: 'organise',
    risk: 'write',
    undo: 'toast',
  }),
  a({
    id: 'project-folder',
    label: 'Project folder',
    icon: 'folder',
    kinds: ['notebook'],
    group: 'settings',
    risk: 'privileged',
  }),
  a({
    id: 'thinking-effort',
    label: 'Thinking effort',
    icon: 'sparkle',
    kinds: ['notebook'],
    group: 'settings',
    risk: 'write',
  }),
  a({
    id: 'exclude-folder',
    label: "Don't bring in",
    icon: 'folderOff',
    kinds: ['notebook'],
    group: 'settings',
    applies: ['folder'],
    risk: 'write',
  }),
  a({
    id: 'delete-notebook',
    label: 'Delete notebook',
    icon: 'trash',
    kinds: ['notebook'],
    group: 'destructive',
    risk: 'delete',
    undo: 'toast',
  }),
  // The older "Also delete its threads and sources" choice of the confirm dialog, kept as its own row now that
  // the dialog is gone (CX1b). Core does it whole, and only for the paired browser (SESSION_WRITES).
  a({
    id: 'delete-notebook-contents',
    label: 'Delete notebook and its contents',
    icon: 'clear',
    kinds: ['notebook'],
    group: 'destructive',
    risk: 'delete',
    undo: 'toast',
  }),

  // ---- Message ---------------------------------------------------------------------------------
  a({
    id: 'copy-as',
    label: 'Copy as…',
    icon: 'copyAs',
    kinds: ['message'],
    group: 'share',
    applies: ['assistant'],
    choices: true,
  }),
  a({
    id: 'previous-question',
    label: 'Previous question',
    icon: 'arrowUp',
    kinds: ['message'],
    group: 'act',
    applies: ['user'],
    binding: 'question.prev',
    shortcut: '[',
  }),
  a({
    id: 'next-question',
    label: 'Next question',
    icon: 'arrowDown',
    kinds: ['message'],
    group: 'act',
    applies: ['user'],
    binding: 'question.next',
    shortcut: ']',
  }),
  a({
    id: 'edit-message',
    label: 'Edit',
    icon: 'edit',
    kinds: ['message'],
    group: 'act',
    applies: ['user'],
    needs: [{ fact: 'idle', reason: "Can't edit while it's still answering." }],
    binding: 'message.edit',
    shortcut: 'e',
    risk: 'write',
  }),
  a({
    id: 'regenerate',
    label: 'Regenerate',
    icon: 'regenerate',
    kinds: ['message'],
    group: 'act',
    applies: ['assistant'],
    needs: NOT_WHILE_ANSWERING('regenerate'),
    binding: 'message.regenerate',
    shortcut: 'r',
    risk: 'spend',
  }),
  a({
    id: 'regenerate-with',
    label: 'Regenerate with…',
    icon: 'model',
    kinds: ['message'],
    group: 'act',
    applies: ['assistant'],
    needs: NOT_WHILE_ANSWERING('regenerate'),
    choices: true,
    binding: 'model.switch',
    shortcut: 'm',
    risk: 'spend',
  }),
  a({
    id: 'branch-here',
    label: 'Branch from here',
    icon: 'branch',
    kinds: ['message', 'selection', 'branchNode'],
    group: 'act',
    needs: NOT_WHILE_ANSWERING('branch'),
    binding: { message: 'message.branch' },
    shortcut: { message: 'b' },
    risk: 'write',
    undo: 'toast',
  }),
  a({
    id: 'run-in-lab',
    label: 'Run in the lab',
    icon: 'node',
    kinds: ['message'],
    group: 'act',
    applies: ['user'],
    binding: 'message.lab',
    shortcut: 'x',
    risk: 'spend',
  }),
  a({
    id: 'fact-check',
    label: 'Fact-check',
    icon: 'factcheck',
    kinds: ['message', 'selection'],
    group: 'ask',
    binding: 'message.factcheck',
    shortcut: 'f',
    risk: 'spend',
    cloud: true,
  }),
  a({
    id: 'beam',
    label: 'Compare with another model',
    icon: 'compare',
    kinds: ['message'],
    group: 'ask',
    binding: 'message.beam',
    shortcut: 'shift+b',
    risk: 'spend',
    cloud: true,
  }),
  a({
    id: 'show-sources',
    label: 'Show sources',
    icon: 'cite',
    kinds: ['message'],
    group: 'ask',
    applies: ['assistant'],
    binding: 'message.cite',
    shortcut: 's',
  }),
  a({
    id: 'open-receipt',
    label: 'Show the receipt',
    icon: 'why',
    kinds: ['message'],
    group: 'ask',
    applies: ['assistant'],
    binding: 'message.why',
  }),
  a({
    id: 'compare-standard',
    label: 'Compare with a standard',
    icon: 'balance',
    kinds: ['message'],
    group: 'ask',
    applies: ['assistant'],
    risk: 'spend',
  }),
  a({
    id: 'ask-another-model',
    label: 'Ask another model',
    icon: 'compare',
    kinds: ['selection'],
    group: 'ask',
    tier: 'pro',
    risk: 'spend',
    cloud: true,
  }),
  a({
    id: 'save-as-note',
    label: 'Save as note',
    icon: 'note',
    kinds: ['message'],
    group: 'organise',
    applies: ['assistant'],
    binding: 'message.note',
    shortcut: 'shift+n',
    risk: 'write',
  }),
  a({
    id: 'quote-in-reply',
    label: 'Quote in reply',
    icon: 'quote',
    kinds: ['message', 'selection'],
    group: 'organise',
    risk: 'write',
  }),
  a({
    id: 'remember-this',
    label: 'Remember this',
    icon: 'memory',
    kinds: ['message'],
    group: 'organise',
    risk: 'write',
    planned: true,
    by: 'CX1b',
  }),
  a({
    id: 'explain-answer',
    label: 'Explain this answer',
    icon: 'info',
    kinds: ['message'],
    group: 'ask',
    risk: 'spend',
    cloud: true,
    planned: true,
    by: 'CX1b',
  }),
  a({
    id: 'show-contradiction',
    label: 'Show the contradiction',
    icon: 'alert',
    kinds: ['message'],
    group: 'ask',
    planned: true,
    by: 'fact-check',
  }),
  a({
    id: 'copy-message-id',
    label: 'Copy message id',
    icon: 'hash',
    kinds: ['message'],
    group: 'settings',
    applies: ['developer'],
  }),
  a({
    id: 'copy-run-id',
    label: 'Copy run id',
    icon: 'sequence',
    kinds: ['message', 'run'],
    group: 'share',
    applies: ['hasRunId'],
  }),
  a({
    id: 'copy-raw-json',
    label: 'Copy raw JSON',
    icon: 'copyDebug',
    kinds: ['message'],
    group: 'settings',
    applies: ['developer'],
  }),
  a({
    id: 'delete-from-here',
    label: 'Delete from here',
    icon: 'trash',
    kinds: ['message', 'branchNode'],
    group: 'destructive',
    needs: NOT_WHILE_ANSWERING('delete'),
    binding: { message: 'message.delete' },
    risk: 'delete',
    undo: 'toast',
  }),

  // ---- Selected text ----------------------------------------------------------------------------
  a({
    id: 'ask-about',
    label: 'Ask about this',
    icon: 'question',
    kinds: ['selection'],
    group: 'ask',
    risk: 'write',
  }),
  a({
    id: 'explain',
    label: 'Explain',
    icon: 'info',
    kinds: ['selection'],
    group: 'ask',
    risk: 'spend',
    cloud: true,
    planned: true,
    by: 'CX1b',
  }),
  a({
    id: 'save-to-note',
    label: 'Save to note',
    icon: 'note',
    kinds: ['selection'],
    group: 'organise',
    risk: 'write',
  }),
  a({
    id: 'search-sources',
    label: 'Search sources for this',
    icon: 'search',
    kinds: ['selection'],
    group: 'ask',
    planned: true,
    by: 'CX1b',
  }),
  a({
    id: 'define',
    label: 'Define',
    icon: 'book',
    kinds: ['selection'],
    group: 'ask',
    risk: 'spend',
    cloud: true,
    planned: true,
    by: 'CX1b',
  }),
  a({
    id: 'suggest-edit',
    label: 'Suggest an edit',
    icon: 'edit',
    kinds: ['selection'],
    group: 'organise',
    risk: 'write',
    planned: true,
    by: 'notes',
  }),

  // ---- Source -----------------------------------------------------------------------------------
  a({
    id: 'try-again',
    label: 'Try again',
    icon: 'regenerate',
    kinds: ['source'],
    group: 'act',
    applies: ['failed'],
    now: 'failed',
    risk: 'write',
  }),
  a({
    id: 'open-original',
    label: 'Open the original',
    icon: 'download',
    kinds: ['source'],
    group: 'act',
    applies: ['fileSource'],
  }),
  a({
    id: 'open-page',
    label: 'Open the page',
    icon: 'ext',
    kinds: ['source'],
    group: 'act',
    applies: ['urlSource'],
  }),
  a({
    id: 'fetch-again',
    label: 'Fetch again',
    icon: 'refetch',
    kinds: ['source'],
    group: 'act',
    applies: ['urlSource'],
    needs: [{ fact: 'idle', reason: "Can't fetch it again while it's still being read." }],
    risk: 'write',
  }),
  a({
    id: 'replace-file',
    label: 'Replace file…',
    icon: 'upload',
    kinds: ['source'],
    group: 'act',
    applies: ['fileSource'],
    needs: [{ fact: 'idle', reason: "Can't replace it while it's still being read." }],
    risk: 'write',
    undo: 'toast',
  }),
  a({
    id: 'versions',
    label: 'Versions',
    icon: 'versions',
    kinds: ['source'],
    group: 'act',
    applies: ['hasVersions'],
  }),
  a({
    id: 'ask-about-source',
    label: 'Ask about this source',
    icon: 'question',
    kinds: ['source'],
    group: 'ask',
    risk: 'write',
    planned: true,
    by: 'CX1b',
  }),
  a({
    id: 'find-citing',
    label: 'Find what cites it',
    icon: 'search',
    kinds: ['source'],
    group: 'ask',
    planned: true,
    by: 'SR4',
  }),
  a({
    id: 'compare-versions',
    label: 'Compare versions',
    icon: 'compare',
    kinds: ['source'],
    group: 'ask',
    applies: ['hasVersions'],
    planned: true,
    by: 'SR2',
  }),
  a({
    id: 'edit-details',
    label: 'Edit details',
    icon: 'hash',
    kinds: ['source'],
    group: 'organise',
    risk: 'write',
  }),
  a({
    id: 'always-include',
    label: 'Always include',
    icon: 'pin',
    kinds: ['source'],
    group: 'organise',
    toggle: { fact: 'alwaysIncluded', label: 'Stop always including' },
    risk: 'write',
    undo: 'toggle',
  }),
  a({
    id: 'move-source',
    label: 'Move to notebook…',
    icon: 'folder',
    kinds: ['source'],
    group: 'organise',
    risk: 'write',
    planned: true,
    by: 'SR2',
  }),
  a({ id: 'copy-title', label: 'Copy title', icon: 'copy', kinds: ['source'], group: 'share' }),
  a({
    id: 're-embed',
    label: 'Re-embed',
    icon: 'regenerate',
    kinds: ['source'],
    group: 'settings',
    now: 'failed',
    planned: true,
    by: 'SR4',
  }),
  a({
    id: 'remove-from-notebook',
    label: 'Remove from notebook',
    icon: 'minus',
    kinds: ['source'],
    group: 'destructive',
    risk: 'write',
    undo: 'toast',
  }),
  a({
    id: 'delete-source',
    label: 'Delete source',
    icon: 'trash',
    kinds: ['source'],
    group: 'destructive',
    risk: 'delete',
    undo: 'toast',
  }),

  // ---- Note -------------------------------------------------------------------------------------
  a({
    id: 'open-beside',
    label: 'Open beside',
    icon: 'panelRight',
    kinds: ['note', 'citation'],
    group: 'act',
    planned: true,
    by: 'notes',
  }),
  a({
    id: 'review-suggestions',
    label: 'Review suggestions',
    icon: 'note',
    kinds: ['note'],
    group: 'act',
    planned: true,
    by: 'notes',
  }),
  a({
    id: 'ask-about-note',
    label: 'Ask about this',
    icon: 'question',
    kinds: ['note'],
    group: 'ask',
    risk: 'write',
    planned: true,
    by: 'notes',
  }),
  a({
    id: 'delete-note',
    label: 'Delete',
    icon: 'trash',
    kinds: ['note'],
    group: 'destructive',
    risk: 'delete',
    undo: 'toast',
  }),

  // ---- Memory item ------------------------------------------------------------------------------
  a({
    id: 'edit',
    label: 'Edit',
    icon: 'edit',
    kinds: ['memory'],
    group: 'act',
    applies: ['editable'],
    risk: 'write',
    undo: 'toggle',
    binding: 'memory.entry.edit',
    shortcut: 'enter',
  }),
  a({
    id: 'show-origin',
    label: 'Show where it came from',
    icon: 'why',
    kinds: ['memory'],
    group: 'ask',
    planned: true,
    by: 'HI1',
  }),
  a({
    id: 'forget',
    label: 'Forget',
    icon: 'trash',
    kinds: ['memory'],
    group: 'destructive',
    risk: 'delete',
    undo: 'toast',
    binding: 'memory.entry.remove',
    shortcut: 'delete',
  }),

  // ---- Model (Admin → Models) ---------------------------------------------------------------------
  a({ id: 'model-edit', label: 'Edit', icon: 'edit', kinds: ['model'], group: 'act', risk: 'write' }),
  a({
    id: 'model-use-here',
    label: 'Use in this thread',
    icon: 'check',
    kinds: ['model'],
    group: 'act',
    risk: 'write',
    planned: true,
    by: 'CX1b',
  }),
  a({
    id: 'model-providers',
    label: 'Providers, routing and cost',
    icon: 'node',
    kinds: ['model'],
    group: 'settings',
    applies: ['openrouter'],
  }),
  a({
    id: 'model-tier',
    label: 'Tier',
    icon: 'layout',
    kinds: ['model'],
    group: 'organise',
    applies: ['tiered'],
    choices: true,
    risk: 'write',
    undo: 'toggle',
  }),
  a({
    id: 'model-toggle',
    label: 'Turn off',
    icon: 'stop',
    kinds: ['model'],
    group: 'destructive',
    toggle: { fact: 'disabled', label: 'Turn on' },
    risk: 'write',
    undo: 'toggle',
  }),
  a({
    id: 'model-remove',
    label: 'Remove',
    icon: 'trash',
    kinds: ['model'],
    group: 'destructive',
    applies: ['custom'],
    risk: 'delete',
    undo: 'toast',
  }),

  // ---- Flow and flow node -----------------------------------------------------------------------
  a({
    id: 'use-flow',
    label: 'Use this flow',
    icon: 'seal',
    kinds: ['flow'],
    group: 'act',
    risk: 'write',
    undo: 'toggle',
  }),
  a({
    id: 'duplicate-flow',
    label: 'Duplicate',
    icon: 'copy',
    kinds: ['flow'],
    group: 'organise',
    risk: 'write',
    planned: true,
    by: 'flows',
  }),
  a({
    id: 'delete-flow',
    label: 'Delete',
    icon: 'trash',
    kinds: ['flow'],
    group: 'destructive',
    risk: 'delete',
    undo: 'toast',
  }),
  a({
    id: 'node-edit',
    label: 'Edit',
    icon: 'edit',
    kinds: ['flowNode'],
    group: 'act',
    shortcut: 'enter',
    binding: 'flow.panel',
  }),
  a({
    id: 'node-bypass',
    label: 'Disable',
    icon: 'eye',
    kinds: ['flowNode'],
    group: 'act',
    toggle: { fact: 'disabled', label: 'Restore' },
    shortcut: 'b',
    binding: 'flow.bypass',
    risk: 'write',
    undo: 'toggle',
  }),
  a({
    id: 'node-copy',
    label: 'Copy',
    icon: 'copy',
    kinds: ['flowNode'],
    group: 'share',
    shortcut: 'mod+c',
    binding: 'flow.copy',
  }),
  a({
    id: 'node-duplicate',
    label: 'Duplicate',
    icon: 'duplicate',
    kinds: ['flowNode'],
    group: 'organise',
    shortcut: 'mod+d',
    binding: 'flow.duplicate',
    risk: 'write',
    undo: 'toggle',
  }),
  a({
    id: 'node-change-model',
    label: 'Change model',
    icon: 'model',
    kinds: ['flowNode'],
    group: 'act',
    risk: 'write',
    planned: true,
    by: 'flows',
  }),
  a({
    id: 'node-delete',
    label: 'Delete',
    icon: 'trash',
    kinds: ['flowNode'],
    group: 'destructive',
    shortcut: 'delete',
    binding: 'flow.delete',
    risk: 'delete',
    undo: 'toggle',
  }),

  // ---- Run --------------------------------------------------------------------------------------
  a({
    id: 'hand-to',
    label: 'Hand to…',
    icon: 'send',
    kinds: ['run'],
    group: 'act',
    risk: 'send',
    planned: true,
    by: 'HO2',
  }),
  a({
    id: 'retry-after-review',
    label: 'Retry after review',
    icon: 'play',
    kinds: ['run'],
    group: 'act',
    applies: ['interrupted'],
    now: 'interrupted',
    risk: 'spend',
  }),
  a({
    id: 'wait-on-run',
    label: 'Wait',
    icon: 'clock',
    kinds: ['run'],
    group: 'act',
    applies: ['stalled'],
    now: 'stalled',
  }),
  a({
    id: 'stop-run',
    label: 'Stop',
    icon: 'stop',
    kinds: ['run'],
    group: 'destructive',
    applies: ['live'],
    risk: 'write',
    undo: 'toast',
  }),

  // ---- Approval (safety-class: nothing here can be hidden, reordered or restyled) ----------------
  a({
    id: 'approve-once',
    label: 'Approve once',
    icon: 'check',
    kinds: ['approval'],
    group: 'act',
    // KB1: A answers the request in front of you, once. A critical one takes a hold (the card says so).
    shortcut: 'a',
    binding: 'approval.allow',
    risk: 'privileged',
    safety: true,
  }),
  a({
    id: 'always-for-this',
    label: 'Always for this…',
    icon: 'seal',
    kinds: ['approval'],
    group: 'act',
    needs: [{ fact: 'rememberable', reason: 'Critical requests are never remembered.' }],
    risk: 'privileged',
    safety: true,
  }),
  a({
    id: 'deny',
    label: 'Decline', // the card's word (cockpit approvals/words.ts); the id stays, it is the contract
    icon: 'close',
    kinds: ['approval'],
    group: 'act',
    shortcut: 'd',
    binding: 'approval.deny',
    risk: 'privileged',
    safety: true,
  }),
  a({
    id: 'ask-why',
    label: 'Ask why',
    icon: 'question',
    kinds: ['approval'],
    group: 'ask',
    risk: 'read',
    safety: true,
  }),

  // ---- File in the project folder -----------------------------------------------------------------
  a({ id: 'copy-path', label: 'Copy path', icon: 'copy', kinds: ['file'], group: 'share' }),
  a({ id: 'reveal', label: 'Reveal', icon: 'eye', kinds: ['file'], group: 'act', planned: true, by: 'WS3' }),
  a({
    id: 'ask-about-file',
    label: 'Ask about this file',
    icon: 'question',
    kinds: ['file'],
    group: 'ask',
    risk: 'write',
    planned: true,
    by: 'CD1',
  }),
  a({
    id: 'find-references',
    label: 'Find references',
    icon: 'search',
    kinds: ['file'],
    group: 'ask',
    planned: true,
    by: 'CD1',
  }),

  // ---- Citation or link -------------------------------------------------------------------------
  a({
    id: 'show-passage',
    label: 'Show the passage',
    icon: 'cite',
    kinds: ['citation'],
    group: 'act',
    planned: true,
    by: 'CX1b',
  }),
  a({
    id: 'open-current-version',
    label: 'Open the current version',
    icon: 'versions',
    kinds: ['citation'],
    group: 'act',
    applies: ['changed'],
  }),
  a({
    id: 'see-changes',
    label: 'See what changed',
    icon: 'compare',
    kinds: ['citation'],
    group: 'act',
    applies: ['changed', 'versionKept'],
  }),
  a({
    id: 'copy-citation-link',
    label: 'Copy link',
    icon: 'link',
    kinds: ['citation'],
    group: 'share',
    planned: true,
    by: 'CX1b',
  }),
  a({
    id: 'check-claim',
    label: 'Check this claim',
    icon: 'factcheck',
    kinds: ['citation'],
    group: 'ask',
    risk: 'spend',
    cloud: true,
    planned: true,
    by: 'fact-check',
  }),

  // ---- Image or artifact ------------------------------------------------------------------------
  a({ id: 'copy-image', label: 'Copy image', icon: 'copy', kinds: ['image'], group: 'share' }),
  a({ id: 'save-as', label: 'Save as…', icon: 'download', kinds: ['image', 'artifact'], group: 'share' }),
  a({
    id: 'open-in-browser',
    label: 'Open in browser',
    icon: 'ext',
    kinds: ['artifact'],
    group: 'act',
    planned: true,
    by: 'artifacts',
  }),
  a({
    id: 'artifact-versions',
    label: 'Versions',
    icon: 'clock',
    kinds: ['artifact'],
    group: 'act',
    applies: ['hasVersions'],
    planned: true,
    by: 'artifacts',
  }),
  a({
    id: 'ask-about-image',
    label: 'Ask about this',
    icon: 'question',
    kinds: ['image', 'artifact'],
    group: 'ask',
    risk: 'write',
    planned: true,
    by: 'CX1b',
  }),

  // ---- Notification (a row of the notification centre, NT2) -----------------------------------
  a({
    id: 'mark-read',
    label: 'Mark as read',
    icon: 'check',
    kinds: ['notification'],
    group: 'organise',
    applies: ['unread'],
    risk: 'write',
  }),
  a({
    id: 'notification-settings',
    label: 'Notification settings…',
    icon: 'settings',
    kinds: ['notification'],
    group: 'settings',
  }),

  // ---- A finished tool or MCP step (CH8) ---------------------------------------------------------
  a({
    id: 'copy-step-output',
    label: 'Copy output',
    icon: 'copy',
    kinds: ['step'],
    group: 'share',
    applies: ['hasResult'],
  }),
  // Writes the same request into the thread's box, unsent. The agent's call then passes the gate on its
  // real arguments like any other, and asks again wherever the rules say so.
  a({
    id: 'run-again',
    label: 'Run again',
    icon: 'play',
    kinds: ['step'],
    group: 'act',
    applies: ['hasThread'],
    risk: 'spend',
  }),
  a({
    id: 'save-step-output-as-source',
    label: 'Save output as a source',
    icon: 'plus',
    kinds: ['step'],
    group: 'organise',
    applies: ['hasResult'],
    needs: [
      {
        fact: 'inNotebook',
        reason: 'Move this thread into a notebook first, then save the output as a source.',
      },
    ],
    risk: 'write',
  }),
  // A grant is only ever made by the approval card's "Remember" path. A finished step has no card, and a
  // grant route of its own would be a second way to make one, so this stays unbuilt until there is a
  // reviewed way to open the Remember choices for a step that has already run.
  a({
    id: 'allow-tool-for-thread',
    label: 'Allow this tool for this thread',
    icon: 'shield',
    kinds: ['step'],
    group: 'settings',
    applies: ['hasThread'],
    risk: 'privileged',
    undo: 'toggle',
    planned: true,
    by: 'CH8b',
  }),

  // ---- Branch tree node -------------------------------------------------------------------------
  a({
    id: 'jump-here',
    label: 'Jump here',
    icon: 'arrowRight',
    kinds: ['branchNode'],
    group: 'act',
    binding: 'tree.open',
    shortcut: 'enter',
  }),
  a({
    id: 'compare-with-here',
    label: 'Compare with where you are',
    icon: 'compare',
    kinds: ['branchNode'],
    group: 'ask',
    binding: 'tree.compare',
    shortcut: 'c',
  }),
  a({
    id: 'rename-branch',
    label: 'Rename',
    icon: 'edit',
    kinds: ['branchNode'],
    group: 'organise',
    risk: 'write',
    undo: 'toggle',
  }),

  // ---- Bars and empty space ---------------------------------------------------------------------
  a({
    id: 'open-settings',
    label: 'Open Settings',
    icon: 'settings',
    kinds: ['bar', 'space'],
    group: 'settings',
    binding: 'settings.open',
  }),
  a({
    id: 'paste',
    label: 'Paste',
    icon: 'copy',
    kinds: ['space'],
    group: 'act',
    risk: 'write',
    planned: true,
    by: 'CX1b',
  }),
  a({
    id: 'quick-settings',
    label: 'Quick settings',
    icon: 'toggles',
    kinds: ['bar', 'space'],
    group: 'settings',
  }),
  a({
    id: 'edit-controls',
    label: 'Edit controls',
    icon: 'layout',
    kinds: ['bar'],
    group: 'settings',
    planned: true,
    by: 'CX1b',
  }),
  a({
    id: 'arrange-tiles',
    label: 'Arrange tiles',
    icon: 'grid',
    kinds: ['space'],
    group: 'organise',
    planned: true,
    by: 'tiles',
  }),

  // ---- Tile and tab (do not exist yet) ----------------------------------------------------------
  a({
    id: 'tile-minimise',
    label: 'Minimise',
    icon: 'minus',
    kinds: ['tile'],
    group: 'act',
    planned: true,
    by: 'tiles',
  }),
  a({
    id: 'tile-maximise',
    label: 'Maximise',
    icon: 'expand',
    kinds: ['tile'],
    group: 'act',
    planned: true,
    by: 'tiles',
  }),
  a({
    id: 'tab-close',
    label: 'Close',
    icon: 'close',
    kinds: ['tab'],
    group: 'act',
    planned: true,
    by: 'tabs',
  }),
  a({
    id: 'tab-pin',
    label: 'Pin',
    icon: 'pin',
    kinds: ['tab'],
    group: 'organise',
    planned: true,
    by: 'tabs',
  }),
  ...SPLIT_ACTIONS,
] as const;

export type ActionId = (typeof DEFS)[number]['id'];

export const ACTIONS: readonly Action[] = DEFS.map((d) => Action.parse(d));

const BY_ID = new Map<string, Action>(ACTIONS.map((x) => [x.id, x]));
export const actionById = (id: string): Action | undefined => BY_ID.get(id);

/** Live: it works today and a menu draws it. */
export const isLive = (x: Action): boolean => x.planned !== true;

/** Every action declared for a kind, in registry order. */
export const actionsFor = (kind: ObjectKind, opts: { planned?: boolean } = {}): Action[] =>
  ACTIONS.filter((x) => x.kinds.includes(kind) && (opts.planned || isLive(x)));

/** The keymap binding an action mirrors on a kind of object, when it has one there. */
export function bindingFor(x: Action, kind: ObjectKind): string | undefined {
  const b = x.binding;
  return typeof b === 'string' ? b : b?.[kind];
}

/** The key an action shows on a kind of object. */
export function shortcutFor(x: Action, kind: ObjectKind): string | undefined {
  const s = x.shortcut;
  return typeof s === 'string' ? s : s?.[kind];
}

export const MENU_KINDS: Record<ObjectKind, MenuKind> = {
  thread: {
    label: 'Thread',
    plural: 'threads',
    quick: ['open-new-window', 'pin', 'copy-link', 'branch-tree'],
    settings: 'Thread settings…',
  },
  notebook: {
    label: 'Notebook',
    plural: 'notebooks',
    quick: ['new-thread', 'project-folder', 'pin', 'colour'],
    settings: 'Notebook settings…',
  },
  message: {
    label: 'Message',
    plural: 'messages',
    quick: ['copy', 'branch-here', 'fact-check', 'save-as-note'],
    settings: 'Developer details',
  },
  selection: {
    label: 'Selected text',
    plural: 'selections',
    quick: ['ask-about', 'explain', 'fact-check', 'copy'],
    settings: 'Settings',
  },
  source: {
    label: 'Source',
    plural: 'sources',
    quick: ['open', 'ask-about-source', 'versions', 'copy-title'],
    settings: 'Source settings…',
  },
  note: {
    label: 'Note',
    plural: 'notes',
    quick: ['open', 'pin', 'ask-about-note', 'copy'],
    settings: 'Note settings…',
  },
  memory: {
    label: 'Memory item',
    plural: 'memory items',
    quick: ['edit', 'copy', 'show-origin', 'move-to'],
    settings: 'Memory settings…',
  },
  model: {
    label: 'Model',
    plural: 'models',
    quick: ['model-use-here', 'model-edit'],
    settings: 'Model settings…',
  },
  flow: {
    label: 'Flow',
    plural: 'flows',
    quick: ['open', 'use-flow', 'duplicate-flow'],
    settings: 'Flow settings…',
  },
  flowNode: {
    label: 'Flow node',
    plural: 'flow nodes',
    quick: ['node-edit', 'node-change-model', 'node-bypass', 'node-copy'],
    settings: 'Node settings…',
  },
  run: {
    label: 'Run',
    plural: 'runs',
    quick: ['open', 'resume', 'hand-to', 'copy-run-id'],
    settings: 'Run settings…',
  },
  approval: { label: 'Approval', plural: 'approvals', quick: [], settings: 'Settings' },
  file: {
    label: 'File',
    plural: 'files',
    quick: ['open', 'reveal', 'ask-about-file', 'copy-path'],
    settings: 'File settings…',
  },
  citation: {
    label: 'Citation',
    plural: 'citations',
    quick: ['open', 'open-beside', 'copy-citation-link', 'show-passage'],
    settings: 'Settings',
  },
  image: {
    label: 'Image',
    plural: 'images',
    quick: ['open', 'copy-image', 'save-as', 'ask-about-image'],
    settings: 'Settings',
  },
  artifact: {
    label: 'Artifact',
    plural: 'artifacts',
    quick: ['open', 'save-as', 'open-in-browser', 'ask-about-image'],
    settings: 'Settings',
  },
  step: {
    label: 'Step',
    plural: 'steps',
    quick: ['copy-step-output', 'run-again', 'save-step-output-as-source'],
    settings: 'Settings',
  },
  branchNode: {
    label: 'Branch point',
    plural: 'branch points',
    quick: [],
    settings: 'Settings',
  },
  notification: {
    label: 'Notification',
    plural: 'notifications',
    quick: ['open', 'mark-read'],
    settings: 'Settings',
  },
  bar: { label: 'Bar', plural: 'bars', quick: [], settings: 'Settings' },
  space: { label: 'Workspace', plural: 'workspaces', quick: [], settings: 'Settings' },
  tile: {
    label: 'Tile',
    plural: 'tiles',
    quick: ['tile-minimise', 'tile-maximise'],
    settings: 'Tile settings…',
    planned: true,
  },
  tab: { label: 'Tab', plural: 'tabs', quick: ['tab-close', 'tab-pin'], settings: 'Settings', planned: true },
};

/** Kinds a menu is drawn for today. */
export const LIVE_KINDS: readonly ObjectKind[] = OBJECT_KINDS.filter((k) => MENU_KINDS[k].planned !== true);

/** What is wrong with the registry, in words. Empty when it is sound. The registry test fails on any line. */
export function checkRegistry(icons?: ReadonlySet<string>): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const x of ACTIONS) {
    if (seen.has(x.id)) out.push(`${x.id}: declared twice`);
    seen.add(x.id);
    if (icons && !icons.has(x.icon)) out.push(`${x.id}: icon "${x.icon}" is not in the icon set`);
    for (const k of x.kinds) if (!(k in MENU_KINDS)) out.push(`${x.id}: unknown kind ${k}`);
    if (x.planned && !x.by) out.push(`${x.id}: a planned action names the row that builds it (by)`);
    if (x.safety) {
      if (x.kinds.some((k) => k !== 'approval')) out.push(`${x.id}: only approvals are safety-class`);
      if (x.now) out.push(`${x.id}: a safety-class action is never ranked into Now`);
      if (x.risk === 'delete') out.push(`${x.id}: a safety-class action is not destructive`);
    }
    if (x.group === 'destructive' && x.risk === 'read')
      out.push(`${x.id}: a destructive action is not read-only`);
    if (x.group === 'destructive' && x.undo === 'none')
      out.push(`${x.id}: a destructive action says how it is undone (undo-first)`);
    if (x.cloud && x.risk === 'read') out.push(`${x.id}: a cloud action is not read-only`);
    if (!/^[A-Z0-9]/.test(x.label)) out.push(`${x.id}: the label starts with a capital`);
    if (x.label.includes('\u2014') || x.label.includes('–')) out.push(`${x.id}: no dashes in a label`);
  }
  for (const [kind, k] of Object.entries(MENU_KINDS) as [ObjectKind, MenuKind][]) {
    if (k.quick.length > QUICK_MAX) out.push(`${kind}: the quick row holds at most ${QUICK_MAX}`);
    for (const q of k.quick) {
      const x = BY_ID.get(q);
      if (!x) out.push(`${kind}: quick row names ${q}, which is not declared`);
      else if (!x.kinds.includes(kind)) out.push(`${kind}: quick row names ${q}, which is not for ${kind}`);
      else if (x.group === 'destructive')
        out.push(`${kind}: ${q} is destructive and cannot be in the quick row`);
    }
    if (kind === 'approval' && k.quick.length) out.push('approval: no quick row');
    if (k.planned !== true && !actionsFor(kind).length)
      out.push(`${kind}: a live kind has at least one live action`);
  }
  return out;
}
