/**
 * ------------------------------------------------------------------
 *  Title    |  Settings panels: Code intelligence
 *  Ref      |  CD1a · settings registry extensions.codeServers
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The language servers' card, as a section of Extensions
 *           |  and automations.
 *  How      |  Its own chunk, so the panel loads only when its section
 *           |  opens (panels.tsx PanelHost).
 * ------------------------------------------------------------------
 */

export { CodeServers } from '../../../codeintel/CodeServers';
