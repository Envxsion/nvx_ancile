/**
 * ------------------------------------------------------------------
 *  Title    |  Stories: resolving conflicts side by side
 *  Ref      |  RP1bc items 3 and 4 · LI1 (docs/testing.md, States gallery)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The resolver in its states: a conflict with three
 *           |  parts, one chosen and one edited, many files, a binary
 *           |  file and one deleted on a side that take a whole side,
 *           |  a rebase, and a model's suggestion on each part.
 *  How      |  A stand-in Core answers the calls the dialog makes (the
 *           |  paths services/core/src/repos/conflictRoutes.ts
 *           |  serves); the dialog is drawn open. Both worlds and the
 *           |  hard strings come from the gallery.
 * ------------------------------------------------------------------
 */

import type { ConflictFile, ConflictFileInfo, ConflictList } from '@nvx/contracts';
import { coreError, quietCore } from '../../testbed/gallery/core';
import { defineStories, na, never } from '../../testbed/gallery/define';
import type { StoryCtx } from '../../testbed/gallery/types';
import { ConflictDialog } from './ConflictResolver';

const ID = 'repo_conflicts';
const noop = () => undefined;
const stage = { fill: true, at: ['tl'] } as const;
const info = (path: string, parts: number, over: Partial<ConflictFileInfo> = {}): ConflictFileInfo => ({
  path,
  kind: 'both_changed',
  text: true,
  parts,
  by_hand: false,
  ...over,
});

/**
 * The conflicted file's path. In the hard data it is the long unbroken path; the list and the file must carry
 * the same one, or the dialog never matches the file it read to the row it came from and shows nothing to choose.
 */
const loginPath = (c: StoryCtx) => (c.hard ? c.str.path : 'src/login.ts');

function login(c: StoryCtx): ConflictFile {
  const hard = c.hard;
  return {
    path: loginPath(c),
    digest: 'story',
    mine: 'main',
    theirs: hard ? c.str.slug : 'feature/login-fix',
    eol: 'lf',
    parts: 3,
    segments: [
      { kind: 'text', lines: ['import { check } from "./check";', '', 'export function login(user) {'] },
      {
        kind: 'conflict',
        index: 0,
        mine: ['  const ok = check(user);', '  return ok;'],
        theirs: ['  if (!user) return false;', hard ? c.str.unbroken : '  return check(user);'],
        base: null,
      },
      { kind: 'text', lines: ['}', '', 'export const LIMIT = 3;'] },
      {
        kind: 'conflict',
        index: 1,
        mine: ['export const WINDOW_MS = 60_000;'],
        theirs: ['export const WINDOW_MS = 30_000;'],
        base: null,
      },
      { kind: 'text', lines: ['', '// Retries are counted per user.'] },
      {
        kind: 'conflict',
        index: 2,
        mine: [],
        theirs: ['export const RETRIES = 5;', 'export const BACKOFF = 2;'],
        base: null,
      },
      { kind: 'text', lines: ['export default login;'] },
    ],
  };
}

const lst = (files: ConflictFileInfo[], over: Partial<ConflictList> = {}): ConflictList => ({
  operation: 'merge',
  mine: 'main',
  theirs: 'feature/login-fix',
  files,
  ...over,
});

function dialog(c: StoryCtx, l: ConflictList | 'never' | 'error', files: Record<string, ConflictFile> = {}) {
  quietCore(c);
  if (l === 'never') c.api('GET', `/repos/${ID}/conflicts`, never);
  else if (l === 'error')
    c.api(
      'GET',
      `/repos/${ID}/conflicts`,
      coreError(
        'repo.unavailable',
        'That repository cannot be read now',
        'The folder may have moved.',
        false,
      ),
      409,
    );
  else c.api('GET', `/repos/${ID}/conflicts`, l);
  for (const f of Object.values(files)) c.api('GET', `/repos/${ID}/conflicts/file`, f);
  return <ConflictDialog repoId={ID} open busy={null} run={async () => null} onClose={noop} />;
}

/** The first radio of the nth part, and so on: the play steps choose with real clicks. */
const pick = (part: number, option: number) => ({
  do: 'click' as const,
  page: true,
  target: `.cf-file-body > .cf-part:nth-of-type(${part}) .ap-radio:nth-child(${option})`,
});

export default defineStories({
  id: 'repos.conflicts',
  title: 'Resolve conflicts',
  minTile: [320, 240],
  maturity: 'draft',
  meta: { layer: 5, intent: 'write', attention: 'high', loaded: 'threeParts' },
  states: {
    loading: { render: (c) => dialog(c, 'never'), stage },
    empty: { render: (c) => dialog(c, lst([])), stage },
    error: { render: (c) => dialog(c, 'error'), stage },
    partial: {
      render: (c) => dialog(c, lst([info(loginPath(c), 3)]), { [loginPath(c)]: login(c) }),
      play: [pick(1, 1), pick(2, 2)],
      stage,
    },
    cancelled: na('Closing the dialog sends nothing and changes nothing: there is no run to cancel.'),
    offline: na(
      'With Core away the whole panel gives way to the Core-away screen, not a state of this dialog.',
    ),
    private: na(
      'The sides are the same in a private notebook. A suggestion in one runs on a model on this computer or is not offered; that has its own state below.',
    ),
    noKey: na(
      'Resolving conflicts uses git, not a provider key. A suggestion with no model says so (its own state).',
    ),
    overBudget: na('Resolving spends nothing. A suggestion is one small model call.'),
    modelUnavailable: na(
      'No model is needed to resolve; a suggestion with no model says so (its own state).',
    ),

    // Own states.
    threeParts: {
      render: (c) =>
        dialog(c, lst([info(loginPath(c), 3)]), {
          [loginPath(c)]: login(c),
        }),
      stage,
    },
    chosenAndEdited: {
      render: (c) => dialog(c, lst([info(loginPath(c), 3)]), { [loginPath(c)]: login(c) }),
      play: [pick(1, 2), pick(2, 3), pick(3, 4)],
      stage,
    },
    manyFiles: {
      render: (c) =>
        dialog(
          c,
          lst([
            info(loginPath(c), 3),
            ...c.list({ normal: 4, hard: 14 }, (i) =>
              info(c.hard ? `${c.str.path}-${i}` : `src/module-${i}.ts`, 1),
            ),
          ]),
          { [loginPath(c)]: login(c) },
        ),
      stage,
    },
    wholeFiles: {
      render: (c) =>
        dialog(
          c,
          lst([
            info('assets/logo.png', 0, { text: false, parts: null }),
            info('docs/old-guide.md', 0, { kind: 'deleted_by_theirs', text: false, parts: null }),
            info('notes.md', 0, { by_hand: true }),
          ]),
        ),
      stage,
    },
    rebase: {
      render: (c) =>
        dialog(
          c,
          lst([info(loginPath(c), 3)], {
            operation: 'rebase',
            mine: 'commit "fix: handle an empty login"',
            theirs: 'main',
          }),
          {
            [loginPath(c)]: login(c),
          },
        ),
      stage,
    },
    // RP1bc item 4: a model's advice on each part, used one by one. The press asks; nothing is chosen for you.
    suggestion: {
      render: (c) => {
        c.api('POST', `/repos/${ID}/conflicts/suggest`, {
          available: true,
          reason: null,
          model: c.hard ? c.str.model : 'claude-sonnet-5-5',
          local: false,
          parts: [
            {
              part: 0,
              take: 'theirs',
              reason: c.hard ? c.str.sentence : 'The other side checks for a missing user first.',
            },
            { part: 1, take: 'mine', reason: 'Mine keeps the longer window.' },
            { part: 2, take: 'both', reason: 'Only theirs has lines here, and mine has none to lose.' },
          ],
        });
        return dialog(c, lst([info(loginPath(c), 3)]), { [loginPath(c)]: login(c) });
      },
      play: [{ do: 'click', page: true, target: '.cf-suggest button' }],
      stage,
    },
    suggestionUsed: {
      render: (c) => {
        c.api('POST', `/repos/${ID}/conflicts/suggest`, {
          available: true,
          reason: null,
          model: 'llama-3.1-8b',
          local: true,
          parts: [
            { part: 0, take: 'theirs', reason: 'The other side checks for a missing user first.' },
            { part: 1, take: 'mine', reason: 'Mine keeps the longer window.' },
            { part: 2, take: 'both', reason: 'Only theirs has lines here.' },
          ],
        });
        return dialog(c, lst([info(loginPath(c), 3)]), { [loginPath(c)]: login(c) });
      },
      play: [
        { do: 'click', page: true, target: '.cf-suggest button' },
        { do: 'wait', ms: 200 },
        { do: 'click', page: true, target: '.cf-suggest button:nth-of-type(2)' },
      ],
      stage,
    },
    suggestionNone: {
      render: (c) => {
        c.api('POST', `/repos/${ID}/conflicts/suggest`, {
          available: false,
          reason:
            'This repository belongs to a private notebook, so only a model on this computer may look at it, and none is set up. Choose each part yourself.',
          model: null,
          local: true,
          parts: [],
        });
        return dialog(c, lst([info(loginPath(c), 3)]), { [loginPath(c)]: login(c) });
      },
      play: [{ do: 'click', page: true, target: '.cf-suggest button' }],
      stage,
    },
  },
});
