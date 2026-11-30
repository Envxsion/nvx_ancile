/**
 * ------------------------------------------------------------------
 *  Title    |  Settings panels: Knowledge and memory
 *  Ref      |  ST1 §2, §3 (spec ST1)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Memory's files, inbox and history (it was Admin ›
 *           |  Memory), the backup to a remote with its key, and
 *           |  Sources (OCR, meaning search, duplicates).
 *  How      |  Memory loses the two switches it used to open with
 *           |  (how memory learns, and learning from things said in
 *           |  passing): they are rows of this group now, one control
 *           |  each. The backup key is the credential it always was,
 *           |  drawn beside the backup instead of among the model
 *           |  keys.
 * ------------------------------------------------------------------
 */

import { MemoryBackupCard } from '../../../memory/MemoryBackupCard';
import { MemoryScreen } from '../../../memory/MemoryScreen';
import { SourcesGroup } from '../../../sources/SourcesGroup';
import { DemoOr } from './DemoOr';
import { DemoMemory } from './demo';

export const Memory = () => <DemoOr sample={DemoMemory} real={MemoryScreen} />;
export const MemoryBackup = MemoryBackupCard;
export const Sources = SourcesGroup;
