/**
 * ------------------------------------------------------------------
 *  Title    |  Settings panels: Privacy and permissions
 *  Ref      |  ST1 §2, §5.7 (spec ST1)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The screens that held privacy and permission settings
 *           |  before ST1: saved permissions (Admin › Permissions),
 *           |  what a private notebook may use, the Auto mode
 *           |  reviewer check, and, new, what leaves this computer.
 *  How      |  Each wraps the component it always was. The permission
 *           |  preset is a row of this group, so the saved
 *           |  permissions no longer carry a copy of its picker.
 *           |  Nothing here changes a permission or creates a grant:
 *           |  a grant is made from an approval, and removed here.
 * ------------------------------------------------------------------
 */

import { AutoReviewSettings, PrivateTier as PrivateTierPanel } from '../../../auto/AutoReviewSettings';
import { CheckReviewers } from '../../../auto/CheckReviewers';
import { PrivateNotebooksGroup } from '../../../privacy/PrivateNotebooksGroup';
import { SafetyLimits } from '../../../privacy/SafetyLimits';
import { Search as SearchPanel } from '../../../search/SearchSettings';
import { LiveGrants } from '../../admin/live';
import { DemoOr } from './DemoOr';
import { DemoGrants } from './demo';
import { WhatLeaves } from './WhatLeaves';

export const ReviewerCheck = CheckReviewers;
export { SafetyLimits };
export const Grants = () => <DemoOr sample={DemoGrants} real={LiveGrants} />;
export const PrivateNotebooks = PrivateNotebooksGroup;
export const Leaves = WhatLeaves;
// WB2a: Search the web.
export const Search = SearchPanel;
// R1: the tier for every private notebook, and Auto review you configure.
export const PrivateTier = PrivateTierPanel;
export const AutoReview = AutoReviewSettings;
