/**
 * ------------------------------------------------------------------
 *  Title    |  Settings panels: Caps and free allowances
 *  Ref      |  BG1 · settings registry models.budget
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Every free allowance and spend cap, as a section of
 *           |  Models › Spend and limits.
 *  How      |  Its own chunk, so the panel loads only when its section
 *           |  opens (panels.tsx PanelHost).
 * ------------------------------------------------------------------
 */

export { Budget } from '../../../fabric/Budget';
