/**
 * ------------------------------------------------------------------
 *  Title    |  Reasoning effort chip
 *  Ref      |  ROADMAP.md EN1 · gateway/effort.ts · docs/prompt-caching.md
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Beside the model chip, for a model that takes a
 *           |  reasoning effort: how hard it thinks in this thread
 *           |  (low, medium or high), or its own default.
 *  How      |  The levels come from the model (Core reads them from
 *           |  the provider's profile, so a model that ignores effort
 *           |  never shows the chip). Choosing saves the setting on
 *           |  the thread (PATCH /threads/:id { effort }); every later
 *           |  message in the thread sends it. It reads the thread
 *           |  itself, so changing it never redraws the composer.
 *  Note     |  Effort is a request setting, not part of the prompt:
 *           |  changing it keeps the cached start of the conversation.
 *           |  Thinking shows folded under the answer (Parts.tsx).
 *  Default  |  A thread that chose nothing follows the default set in
 *           |  Settings › Models › Defaults and routing (the one home
 *           |  for effort and thinking), after a notebook's own (Pro).
 *           |  The menu says what it is and opens that row.
 *  EN1 Pro  |  With a notebook, the menu also offers Auto (the
 *           |  models are asked how hard a question is, and the
 *           |  effort follows) and a default for the whole notebook.
 *           |  A thread's own choice still wins; the receipt's Why
 *           |  line says what applied. Without Pro those rows carry a
 *           |  Pro mark and open a card that says what unlocks them.
 * ------------------------------------------------------------------
 */

import { Button, Dialog } from '@nvx/aperture';
import type { Effort } from '@nvx/contracts';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useChipMenus } from '../chips/useChipMenus';
import { api } from '../lib/api';
import { useThread } from '../lib/data';
import { defaultWords, NO_DEFAULT, useNotebookEffort } from '../pro/NotebookEffort';
import { ProUpsell } from '../pro/slot';
import { Icon } from '../ui/Icon';
import { COMPOSER_ICONS } from '../ui/icons/surfaces';
import { DropMenu, type MenuEntry } from '../ui/Menu';
import { BarLabel, Tip } from '../ui/primitives';
import { EFFORT_WORDS, setEffort } from './effort';

export function EffortChip({ threadId, levels }: { threadId: string; levels: readonly Effort[] }) {
  const thread = useThread(threadId).data;
  const value = thread?.effort ?? null;
  const notebookId = thread?.notebookId ?? null;
  const pro = useNotebookEffort(notebookId);
  // Your default for a thread that chose nothing (Settings › Models). Reading it never blocks the chip.
  const standing = useQuery({
    queryKey: ['models', 'defaults'],
    queryFn: () => api.get<{ effort: Effort | null }>('/models/defaults'),
    staleTime: 60_000,
    retry: false,
  }).data?.effort;
  const [upsell, setUpsell] = useState(false);
  const fromNotebook = value === null && pro.usable ? pro.value : undefined;
  const notebookWord = fromNotebook?.auto
    ? 'Auto'
    : fromNotebook?.level
      ? EFFORT_WORDS[fromNotebook.level]
      : null;
  const defaultWord = standing && levels.includes(standing) ? EFFORT_WORDS[standing] : null;
  const word = value ? EFFORT_WORDS[value] : (notebookWord ?? defaultWord);
  const saveDefault = (v: typeof NO_DEFAULT) => void pro.save(v);
  // Pro's rows need a notebook to hold the default; a thread outside one keeps the free menu.
  const proRows: MenuEntry[] =
    !notebookId || pro.loading
      ? []
      : pro.usable
        ? [
            { kind: 'separator' },
            { kind: 'label', label: 'This notebook' },
            {
              label: 'Auto, by how hard the question is',
              icon: pro.value?.auto ? 'check' : undefined,
              onSelect: () => {
                // Choosing Auto hands the thread back to the notebook, so it takes effect here too.
                if (pro.value?.auto) return saveDefault(NO_DEFAULT);
                saveDefault({ level: null, auto: true });
                if (value !== null) void setEffort(threadId, null);
              },
            },
            {
              kind: 'sub',
              label: 'Notebook default',
              icon: 'notebook',
              items: [
                { kind: 'label', label: `Now: ${defaultWords(pro.value)}` },
                ...([null, ...levels] as (Effort | null)[]).map(
                  (l): MenuEntry => ({
                    label: l ? EFFORT_WORDS[l] : 'Model default',
                    icon: !pro.value?.auto && (pro.value?.level ?? null) === l ? 'check' : undefined,
                    onSelect: () => saveDefault({ level: l, auto: false }),
                  }),
                ),
              ],
            },
          ]
        : [
            { kind: 'separator' },
            { kind: 'label', label: 'This notebook' },
            { label: 'Auto (Pro)', icon: 'seal', onSelect: () => setUpsell(true) },
            { label: 'Notebook default (Pro)', icon: 'seal', onSelect: () => setUpsell(true) },
          ];
  // Scope in words, Make default and Open in Settings, and the right-click menu (CX1 section 3).
  const menus = useChipMenus('effort', {
    value,
    valueWords: word ?? 'Model default',
    defaultWords: defaultWord ?? 'Model default',
    reset: () => void setEffort(threadId, null),
    ...(notebookId && pro.usable && value
      ? { setForNotebook: () => saveDefault({ level: value, auto: false }) }
      : { notebookReason: !notebookId ? 'No notebook' : !pro.usable ? 'Pro' : 'Pick a level' }),
  });
  const items: MenuEntry[] = [
    { kind: 'label', label: 'How hard the model thinks' },
    {
      label:
        fromNotebook && notebookWord
          ? `Notebook default (${notebookWord})`
          : defaultWord
            ? `Your default (${defaultWord})`
            : 'Model default',
      icon: value === null ? 'check' : undefined,
      onSelect: () => void setEffort(threadId, null),
    },
    ...levels.map(
      (l): MenuEntry => ({
        label: EFFORT_WORDS[l],
        icon: value === l ? 'check' : undefined,
        onSelect: () => void setEffort(threadId, l),
      }),
    ),
    ...proRows,
    ...menus.foot,
    { kind: 'label', label: 'Higher can cost more. Changing it keeps the cache.' },
  ];
  const from = word && value === null ? (notebookWord ? ', from the notebook' : ', from your default') : '';
  const said = `Thinking effort: ${word ? word.toLowerCase() : 'model default'}${from}`;
  return (
    <>
      <DropMenu
        align="start"
        side="top"
        items={items}
        context={menus.context}
        trigger={
          <Tip label={word ? said : 'Thinking effort: the model default'}>
            <button
              type="button"
              className="effort-chip"
              data-set={value ?? undefined}
              data-tour="effort-chip"
              aria-label={`${said}. Change`}
            >
              <Icon name={COMPOSER_ICONS.effort} size={12} />
              <BarLabel full={word ? `Effort: ${word}` : 'Effort'} short={word ?? 'Effort'} />
              <Icon name="chevronDown" size={10} className="composer__chev" />
            </button>
          </Tip>
        }
      />
      {upsell ? (
        <Dialog.Root open onOpenChange={setUpsell}>
          <Dialog.Portal>
            <Dialog.Overlay />
            <Dialog.Content className="pack-picker" aria-describedby={undefined}>
              <Dialog.Title>
                <Icon name={COMPOSER_ICONS.effort} size={18} /> Effort for the whole notebook
              </Dialog.Title>
              <div className="pack-picker__locked">
                <p>
                  Choosing the effort for one thread is free and stays that way. Auto and a default for every
                  thread in a notebook are part of Pro.
                </p>
                <ProUpsell feature="flow_lab" build={pro.build} />
              </div>
              <div className="ap-dialog__actions">
                <Dialog.Close asChild>
                  <Button type="button">Close</Button>
                </Dialog.Close>
              </div>
            </Dialog.Content>
          </Dialog.Portal>
        </Dialog.Root>
      ) : null}
    </>
  );
}
