/**
 * ------------------------------------------------------------------
 *  Title    |  Memory file groups
 *  Ref      |  DESIGN.md §6.1
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  How memory files are grouped for a person: the file
 *           |  list in the browser and the picker that moves an entry
 *           |  to another file read the same table.
 *  How      |  One list of groups (kind, label, icon, one-line blurb)
 *           |  and the test for a guide file (README.md, _template.md),
 *           |  which explains a folder and holds no memory.
 * ------------------------------------------------------------------
 */

import type { MemoryKind } from '@nvx/contracts';
import type { IconName } from '../ui/Icon';

export const GROUPS: { kind: MemoryKind; label: string; icon: IconName; blurb: string }[] = [
  { kind: 'agents', label: 'House rules', icon: 'shield', blurb: 'For every model. Only you change these.' },
  { kind: 'user', label: 'About you', icon: 'user', blurb: 'Preferences learned from your corrections.' },
  { kind: 'projects', label: 'Notebooks', icon: 'notebook', blurb: 'Decisions and findings per notebook.' },
  { kind: 'failures', label: 'Lessons', icon: 'zap', blurb: 'What went wrong, and what fixed it.' },
  { kind: 'models', label: 'Models', icon: 'model', blurb: 'Quirks of each model, learned in use.' },
  { kind: 'other', label: 'Other files', icon: 'file', blurb: 'Anything else in the folder.' },
];

export const isGuide = (path: string) => /(^|\/)(README|_template)\.md$/i.test(path);
