/**
 * ------------------------------------------------------------------
 *  Title    |  Stories: source card
 *  Ref      |  LI1 · docs/testing.md (States gallery)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  One source as the notebook's list draws it
 *           |  (SourceCard.tsx): being read, ready, stale, failed and
 *           |  what to do about it, a duplicate of another, with a
 *           |  crowd of tags, a title that will not break, in the
 *           |  compact form and in select mode.
 *  How      |  The card is built from a view (SourceView) with no
 *           |  fetching, so a state is a source and how it is shown.
 * ------------------------------------------------------------------
 */

import { defineStories, na } from '../../testbed/gallery/define';
import type { StoryCtx } from '../../testbed/gallery/types';
import type { SourceView } from '../lib/types';
import { SourceCard } from './SourceCard';

const source = (c: StoryCtx, over: Partial<SourceView> = {}): SourceView => ({
  id: 'src_gallery',
  title: c.str.title,
  kind: 'file',
  status: 'ready',
  detail: c.hard ? `${c.str.model} · ${c.num.big} chunks` : 'PDF · 18 pages · 212 chunks',
  contextLevel: 'full',
  tags: ['supplier', 'sodium-ion'],
  createdAt: c.ago(2 * 86_400_000),
  ...over,
});

const card = (
  c: StoryCtx,
  over: Partial<SourceView> = {},
  props: { compact?: boolean; selecting?: boolean; selected?: boolean; alwaysIncluded?: boolean } = {},
) => (
  <div style={{ padding: 8 }}>
    <SourceCard s={source(c, over)} notebookId="nbk_gallery" {...props} />
  </div>
);

const failed = (c: StoryCtx, title: string, hint: string, code?: string) =>
  card(c, {
    status: 'failed',
    detail: 'Could not be read',
    error: { title, hint, ...(code ? { code } : {}) },
  });

export default defineStories({
  id: 'sources.card',
  title: 'Source card',
  // Room for the kind, the detail and the age to wrap onto a second line in the narrowest tile.
  minTile: [240, 120],
  maturity: 'draft',
  meta: { layer: 2, intent: 'inspect', attention: 'low' },
  states: {
    loading: (c) =>
      card(c, { status: 'extracting', detail: 'Reading page 14 of 52', progress: 0.27, tags: [] }),
    empty: (c) =>
      card(c, { kind: 'text', title: 'Pasted text', detail: 'Text · 1 chunk', tags: [], uri: null }),
    error: (c) =>
      failed(
        c,
        'This PDF is a scan',
        c.hard ? c.str.paragraph : 'It has no text to read. Read it with OCR, or add a text version.',
        'extract.scanned_pdf',
      ),
    partial: (c) =>
      card(c, { kind: 'url', status: 'stale', detail: 'Changed upstream 2 days ago', uri: c.str.url }),
    cancelled: na(
      'Removing a source shows an Undo toast (see notify.toast); the card itself has no cancelled state.',
    ),
    offline: na(
      'A source card is drawn from the list the Cockpit already has; Core being down does not change it.',
    ),
    private: na('A private notebook changes what leaves the machine, not how the card is drawn.'),
    noKey: (c) =>
      failed(
        c,
        'No key to embed with',
        'Add an OpenAI key in Settings → Models, or switch to the local embedder, then try again.',
        'embed.no_key',
      ),
    overBudget: (c) =>
      failed(
        c,
        'The monthly limit is reached',
        'Embedding is paused until you raise the limit in Settings → Models → Spend and limits.',
        'budget.exhausted',
      ),
    modelUnavailable: (c) =>
      failed(
        c,
        'The embedding model is not available',
        'Pull it in Ollama or choose another in Settings → Models, then try again.',
        'embed.model_unavailable',
      ),

    kinds: (c) => (
      <div style={{ display: 'grid', gap: 8, padding: 8 }}>
        {(['file', 'url', 'text', 'thread'] as const).map((kind) => (
          <SourceCard
            key={kind}
            s={source(c, { id: `src_${kind}`, kind, uri: kind === 'url' ? c.str.url : null })}
            notebookId="nbk_gallery"
          />
        ))}
      </div>
    ),
    manyTags: (c) =>
      card(c, { tags: c.list({ normal: 6, hard: 20 }, (i) => (i === 0 ? c.str.german : `tag-${i}`)) }),
    duplicate: (c) =>
      card(c, { duplicateOf: { sourceId: 'src_other', title: c.str.title, kind: 'new_version' } }),
    contextOff: (c) => card(c, { contextLevel: 'off' }),
    compact: (c) => card(c, {}, { compact: true }),
    selecting: (c) => card(c, {}, { selecting: true, selected: true }),
  },
});
