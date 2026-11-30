/**
 * ------------------------------------------------------------------
 *  Title    |  Stories: the file picker and drop zone
 *  Ref      |  FP1 · docs/testing.md (States gallery)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The one picker in each state: at rest (limits said
 *           |  first), mid-drag (the zone says what will happen), a
 *           |  folder dragged, uploading, a file refused, a file too
 *           |  big, a private notebook, and picking off with its
 *           |  reason. The zone is drawn over the picker itself so
 *           |  it is checked in a tile.
 * ------------------------------------------------------------------
 */

import { defineStories, na } from '../../../testbed/gallery/define';
import type { StoryCtx } from '../../../testbed/gallery/types';
import { FilePicker } from './FilePicker';
import type { Refusal } from './intake';

const noop = () => undefined;
const box = (node: React.ReactNode) => <div style={{ padding: 8, minWidth: 0 }}>{node}</div>;

const refusals = (c: StoryCtx): Refusal[] => [
  {
    name: c.hard ? c.str.unbroken : 'setup.exe',
    reason: 'type',
    words: `${c.hard ? c.str.unbroken : 'setup.exe'} is not a type this takes. It takes PDF, Word, PowerPoint, Excel, web pages, markdown, text and code.`,
  },
  {
    name: 'notes.pdf',
    reason: 'repeat',
    words: 'notes.pdf is already here, so it was left out.',
  },
];

export default defineStories({
  id: 'ui.file-picker',
  title: 'File picker and drop zone',
  minTile: [300, 420],
  maturity: 'draft',
  meta: { layer: 2, intent: 'write', attention: 'low' },
  states: {
    loading: na('Choosing files waits for nothing; uploads show their own progress below.'),
    empty: (c) =>
      box(<FilePicker kind="sources" scope="self" onPick={noop} name={c.hard ? c.str.title : undefined} />),
    error: (c) =>
      box(<FilePicker kind="sources" scope="self" onPick={noop} seed={{ refused: refusals(c) }} />),
    partial: (c) =>
      box(
        <FilePicker
          kind="sources"
          scope="self"
          onPick={noop}
          uploads={[
            {
              name: c.hard ? c.str.path : 'Tide tables 2026.pdf',
              size: 3_000_000,
              progress: 0.62,
              state: 'sending',
            },
            { name: 'Notes.md', size: 4_000, progress: 1, state: 'done' },
            { name: c.hard ? c.str.german : 'Scan 14.pdf', size: 9_000_000, progress: 0.2, state: 'failed' },
          ]}
        />,
      ),
    cancelled: na(
      'Dismissing a refusal removes only the message; no file was taken, so there is nothing to undo.',
    ),
    offline: (c) =>
      box(
        <FilePicker
          kind="sources"
          scope="self"
          onPick={noop}
          disabledReason={
            c.hard
              ? c.str.sentence
              : 'NVX Ancile is not running, so files cannot be added yet. Start it, then try again.'
          }
        />,
      ),
    private: (c) =>
      box(
        <FilePicker
          kind="sources"
          scope="self"
          privateNotebook
          onPick={noop}
          name={c.hard ? c.str.title : undefined}
        />,
      ),
    noKey: na('Adding a file calls no model.'),
    overBudget: na('Adding a file calls no model; reading it later is the sources screen’s own state.'),
    modelUnavailable: na('Adding a file calls no model.'),
    dragging: (c) =>
      box(
        <FilePicker
          kind="sources"
          scope="self"
          onPick={noop}
          seed={{ drag: { files: c.hard ? 12000 : 3, link: false } }}
        />,
      ),
    draggingPrivate: (c) =>
      box(
        <FilePicker
          kind="sources"
          scope="self"
          privateNotebook
          onPick={noop}
          seed={{ drag: { files: c.hard ? 12000 : 1, link: false } }}
        />,
      ),
    draggingLink: (c) =>
      box(
        <FilePicker
          kind="sources"
          scope="self"
          onPick={noop}
          seed={{ drag: { files: 0, link: true } }}
          name={c.hard ? c.str.title : undefined}
        />,
      ),
    tooBig: (c) =>
      box(
        <FilePicker
          kind="sources"
          scope="self"
          onPick={noop}
          seed={{
            refused: [
              {
                name: c.hard ? c.str.unbroken : 'Archive of scans.pdf',
                reason: 'size',
                words: `${c.hard ? c.str.unbroken : 'Archive of scans.pdf'} is 1.4 GB, over the 200 MB limit. Split it, or choose the part you need.`,
              },
            ],
          }}
        />,
      ),
    singleFile: (c) =>
      box(<FilePicker kind="import" scope="self" onPick={noop} name={c.hard ? c.str.title : undefined} />),
  },
});
