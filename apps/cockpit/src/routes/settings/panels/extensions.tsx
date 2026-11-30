/**
 * ------------------------------------------------------------------
 *  Title    |  Settings panels: Extensions and automations
 *  Ref      |  ST1 §2 (spec ST1)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  What was Admin › Plugins and Admin › Automations: the
 *           |  one list of tools and where each comes from, MCP
 *           |  servers, the servers Claude Code already has, the apps
 *           |  allowed into NVX Ancile, and the jobs that run by
 *           |  themselves.
 *  How      |  The Plugins screen was four sections on one page;
 *           |  each is its own panel now, in the section that names
 *           |  it. Each keeps its component and its permission
 *           |  checks.
 * ------------------------------------------------------------------
 */

import { AutomationsScreen } from '../../../ops/AutomationsScreen';
import { ClaudeCodeMcpSection } from '../../../ops/ClaudeCodeMcp';
import { McpServersSection } from '../../../ops/McpServers';
import { ConnectedAppsSection, ToolsSection } from '../../../ops/PluginsScreen';

export const Tools = ToolsSection;
export const McpServers = McpServersSection;
export const ClaudeMcp = ClaudeCodeMcpSection;
export const ConnectedApps = ConnectedAppsSection;
export const Automations = AutomationsScreen;
