/**
 * ------------------------------------------------------------------
 *  Title    |  Settings panels: This computer
 *  Ref      |  ST1 §2, §3 (spec ST1)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Licence (Admin), storage with its limits (Settings ›
 *           |  Storage), Recently deleted with its tidy-up (the
 *           |  sidebar, Settings › Trash and Diagnostics), the
 *           |  desktop app's settings, and moving from a backup.
 *  How      |  Storage and history is one page: what uses space,
 *           |  the two limits, the list of Recently deleted and the
 *           |  tidy-up. Each wraps the component it always was.
 * ------------------------------------------------------------------
 */

import { DesktopGroup } from '../../../desktop/DesktopGroup';
import { LicenceScreen } from '../../../ops/LicenceScreen';
import { PairedBrowsers as PairedBrowsersPanel } from '../../../pairing/PairedBrowsers';
import { LastGood as LastGoodPanel, SafeMode as SafeModePanel } from '../../../safe/RecoveryPanels';
import { MoveComputer } from '../../../setup/MoveComputer';
import { StorageGroup } from '../StorageGroup';
import { TrashPanel } from './TrashPanel';

export const Licence = LicenceScreen;
export const Storage = StorageGroup;
export const Trash = TrashPanel;
export const Desktop = DesktopGroup;
export const Moving = MoveComputer;
export const LastGood = LastGoodPanel;
export const SafeMode = SafeModePanel;
export const PairedBrowsers = PairedBrowsersPanel;
