/**
 * ------------------------------------------------------------------
 *  Title    |  Claude Code's tools, in Ancile's terms
 *  Ref      |  docs/claude-code.md (Approvals) · DESIGN.md §5
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Every tool call a live Claude Code session makes is
 *           |  decided by Ancile's gate, in the same vocabulary as chat
 *           |  and the lab, so the same grants, policies and tiers
 *           |  apply: Read is fs.read on fs:<path>, Edit is fs.write,
 *           |  Bash is shell.exec on shell:<command>.
 *  How      |  The gate for a session is made with the session's
 *           |  folder as its root (claudecode/live.ts), so a write
 *           |  inside the folder stays gated and one outside it is
 *           |  critical (base.cedar). Reads inside the folder run;
 *           |  reads outside it ask. Paths become posix resources
 *           |  ("C:\a\b" → fs:/C:/a/b). Claude Code's own bookkeeping
 *           |  tools (Agent, TodoWrite, Skill, ToolSearch, …) run.
 *           |  SendMessage is not bookkeeping: it reaches other agents
 *           |  and sessions, some beyond this machine, so it is a gated
 *           |  send (critical once the thread has read outside text).
 *           |  mcp__<server>__<tool> is mcp.<server>.<tool> on
 *           |  mcp:<server>/<tool>, except Ancile's own server
 *           |  ("ancile"): its knowledge tools read the notebook, and
 *           |  a hosted MCP tool is checked as that tool, on its real
 *           |  arguments.
 * ------------------------------------------------------------------
 */

import { isAbsolute, resolve } from 'node:path';
import type { Tier } from '@nvx/contracts';
import { type CaseMode, knownCaseMode } from '../files/pathrules';
import type { ToolSpec } from '../tools/registry';
import { cwdInside } from './store';

export const CLAUDE_CODE_PRINCIPAL = 'agent:claude-code';
/** The key of Ancile's own MCP server in a session's config. */
export const ANCILE_MCP_SERVER = 'ancile';
/** Ancile's knowledge tools on that server. */
export const ANCILE_TOOLS = ['search', 'read_source', 'memory_search'] as const;

export interface MappedTool {
  action: string;
  resource: string;
  tier: Tier;
  destructive: boolean;
  /** A hosted MCP tool's own name, when the call is one. */
  hosted?: string;
  /**
   * The grammar the command will run under (GH1a's GateRequest.shell), so the gate's read-only rung
   * applies only where a parser exists for it: Claude Code's Bash and Monitor run through Git Bash on
   * Windows and sh elsewhere (posix); its PowerShell tool is pwsh. live.ts passes it on the gate request.
   */
  shell?: 'cmd' | 'pwsh' | 'posix';
}

export interface MapContext {
  /** The session's folder, as the OS writes it. */
  cwd: string;
  notebookId: string | null;
  workspaceId: string;
  /** The hosted tool behind a name on Ancile's server. */
  hosted?: (name: string) => ToolSpec | undefined;
  platform?: NodeJS.Platform;
  /** What is known about how the session folder's volume treats letter case; the real disk's answer when absent. */
  caseMode?: (root: string) => CaseMode;
}

/** LSP reads the file it is asked about (file_path), so it is a read on that path. */
const READS = new Set(['Read', 'Glob', 'Grep', 'LS', 'NotebookRead', 'LSP']);
const WRITES = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit']);
const SHELLS = new Set(['Bash', 'PowerShell']);
/**
 * Claude Code's own bookkeeping: no effect outside the session. Checked against the public tools
 * reference (code.claude.com/docs/en/tools-reference) on 16 Nov 2026 by the test in
 * test/claudecode/permission-map.test.ts, which fails on a public name this map does not know, so a
 * CLI release cannot slip a tool that runs or sends something into this set. Older names a
 * release may still send (Task, TodoRead, SlashCommand, KillBash, BashOutput) stay here.
 */
const AUTO = new Set([
  'Agent',
  'Task',
  'TodoWrite',
  'TodoRead',
  'Skill',
  'ToolSearch',
  'ExitPlanMode',
  'EnterPlanMode',
  'AskUserQuestion',
  'SlashCommand',
  'BashOutput',
  'TaskOutput',
  'TaskCreate',
  'TaskUpdate',
  'TaskList',
  'TaskGet',
  'TaskStop',
  'KillShell',
  'KillBash',
  'ListMcpResourcesTool',
  'ReadMcpResourceTool',
  'ListAgents',
  'CronList',
  'CronDelete',
  'EndConversation',
  'ReportFindings',
  'ScheduleWakeup',
  // Drafts a report on this machine; nothing is sent until the person chooses to.
  'SendFeedback',
  'SubagentHandback',
  'WaitForMcpServers',
]);
/**
 * Known, and asked about: each one runs something later, writes outside the thread, or sends
 * something off this machine. The gate decides on the name (the tier is gated, so Balanced asks).
 */
const GATED = new Set([
  // Publishes a file to claude.ai.
  'Artifact',
  // A prompt that runs later in the session.
  'CronCreate',
  // Makes a git worktree (writes beside the folder); leaving one may remove it.
  'EnterWorktree',
  'ExitWorktree',
  // A desktop or phone notification, through Anthropic's service.
  'PushNotification',
  // Cloud scheduled tasks on claude.ai.
  'RemoteTrigger',
  // Sends files to the person's device through Anthropic's service.
  'SendUserFile',
  // Uploads the onboarding guide for a share link.
  'ShareOnboardingGuide',
  // Runs a script that drives subagents in the background.
  'Workflow',
]);

const str = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v : undefined);

/**
 * How this map treats a Claude Code tool name: 'unknown' is a name no set lists (it is gated by
 * default, and the audit test fails on it so the list is looked at on each CLI release).
 */
export function toolClass(
  name: string,
): 'read' | 'write' | 'shell' | 'monitor' | 'web' | 'send' | 'mcp' | 'auto' | 'gated' | 'unknown' {
  if (READS.has(name)) return 'read';
  if (WRITES.has(name)) return 'write';
  if (SHELLS.has(name)) return 'shell';
  if (name === 'Monitor') return 'monitor';
  if (name === 'WebFetch' || name === 'WebSearch') return 'web';
  if (name === SEND_MESSAGE) return 'send';
  if (/^mcp__(.+?)__(.+)$/.test(name)) return 'mcp';
  if (AUTO.has(name)) return 'auto';
  if (GATED.has(name)) return 'gated';
  return 'unknown';
}

/**
 * A3: Monitor runs a command in the background (same rules as Bash) or opens a WebSocket. The command is
 * a shell call on its text; the socket is a network call on its URL, written as the http(s) address the
 * reach floors read (ws and http share default ports), so a private address or Core's own port is seen.
 */
function mapMonitor(args: Record<string, unknown>): MappedTool {
  const command = str(args.command);
  if (command)
    return {
      action: 'shell.exec',
      resource: `shell:${command}`,
      tier: 'gated',
      destructive: true,
      shell: 'posix',
    };
  const ws = args.ws && typeof args.ws === 'object' ? (args.ws as Record<string, unknown>) : undefined;
  const url = str(ws?.url) ?? str(args.ws);
  if (url)
    return {
      action: 'web.fetch',
      resource: `http:${url.replace(/^wss:/i, 'https:').replace(/^ws:/i, 'http:')}`,
      tier: 'gated',
      destructive: false,
    };
  // Neither a command nor a socket: nothing this map can read, so it is asked about as itself.
  return { action: 'claude_code.Monitor', resource: 'claude_code:Monitor', tier: 'gated', destructive: true };
}

/**
 * GH1e: SendMessage delivers text to another agent: a team mate, a subagent, or one of the person's other
 * Claude Code sessions on this machine or beyond it (cloud and Remote Control sessions, through Anthropic's
 * servers). It is a send, not bookkeeping: gated (it asks in Balanced), and outward-capable for the taint
 * rule (permissions/auto/sources.ts `outward`), so once the thread has read outside text it is critical and
 * asks every time. The resource names the recipient (`to`) so a grant can be as narrow as one session; the
 * message itself stays in the args, where the need-to-know check and the secret detector read it.
 */
export const SEND_MESSAGE = 'SendMessage';

function mapSendMessage(args: Record<string, unknown>): MappedTool {
  const to = str(args.to)?.trim().slice(0, 200);
  return {
    action: `claude_code.${SEND_MESSAGE}`,
    resource: `claude_code:${SEND_MESSAGE}${to ? `/${to}` : ''}`,
    tier: 'gated',
    destructive: false,
  };
}

/** A real path (relative to the session folder when not absolute) as a posix resource path. */
export function resourcePath(
  raw: string | undefined,
  cwd: string,
  platform: NodeJS.Platform = process.platform,
): string {
  const abs = raw ? (isAbsolute(raw) || /^[a-zA-Z]:[\\/]/.test(raw) ? raw : resolve(cwd, raw)) : cwd;
  const p = withDrive(abs, cwd, platform).replace(/\\/g, '/');
  return p.startsWith('/') ? p : `/${p}`;
}

/** QF15g: on Windows a drive-less absolute path ("/Users/me/x") is on the session folder's drive, as the file tools read it. */
function withDrive(abs: string, cwd: string, platform: NodeJS.Platform): string {
  if (platform !== 'win32' || !/^[\\/](?![\\/])/.test(abs)) return abs;
  const drive = /^\/?([a-zA-Z]:)/.exec(cwd.replace(/\\/g, '/'))?.[1];
  return drive ? `${drive}${abs}` : abs;
}

/** The gate request's fields that come from the map, the shell grammar included (GH1a). */
export function gateFields(m: MappedTool) {
  return {
    action: m.action,
    resource: m.resource,
    toolTier: m.tier,
    destructive: m.destructive,
    ...(m.shell && { shell: m.shell }),
  };
}

/** The session folder as the gate's root (same form as resourcePath). */
export const gateRoot = (cwd: string) => resourcePath(cwd, cwd);

function pathOf(input: Record<string, unknown>): string | undefined {
  return str(input.file_path) ?? str(input.notebook_path) ?? str(input.path);
}

export function mapTool(name: string, input: unknown, ctx: MapContext): MappedTool {
  const args = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  const platform = ctx.platform ?? process.platform;
  if (READS.has(name)) {
    const raw = pathOf(args);
    // A read inside the session folder needs no asking, so it is let in only on what is known about the
    // folder's volume: other capitals count as inside once it is known to ignore case, and ask until then.
    const mode = ctx.caseMode ? ctx.caseMode(ctx.cwd) : knownCaseMode(ctx.cwd, platform);
    const inside =
      !raw ||
      cwdInside(withDrive(resourcePathNative(raw, ctx.cwd), ctx.cwd, platform), ctx.cwd, platform, mode);
    return {
      action: 'fs.read',
      resource: `fs:${resourcePath(raw, ctx.cwd, platform)}`,
      tier: inside ? 'auto' : 'gated',
      destructive: false,
    };
  }
  if (WRITES.has(name))
    return {
      action: 'fs.write',
      resource: `fs:${resourcePath(pathOf(args), ctx.cwd, platform)}`,
      // Outside the session folder base.cedar raises this to critical.
      tier: 'gated',
      destructive: false,
    };
  if (SHELLS.has(name))
    return {
      action: 'shell.exec',
      resource: `shell:${str(args.command) ?? ''}`,
      tier: 'gated',
      destructive: true,
      // Bash is Git Bash on Windows and sh elsewhere; PowerShell is its own grammar.
      shell: name === 'PowerShell' ? 'pwsh' : 'posix',
    };
  if (name === 'Monitor') return mapMonitor(args);
  if (name === SEND_MESSAGE) return mapSendMessage(args);
  if (name === 'WebFetch')
    return {
      action: 'web.fetch',
      resource: `http:${str(args.url) ?? ''}`,
      tier: 'gated',
      destructive: false,
    };
  if (name === 'WebSearch')
    return {
      action: 'web.search',
      resource: `web:search/${str(args.query) ?? ''}`,
      tier: 'gated',
      destructive: false,
    };
  const mcp = /^mcp__(.+?)__(.+)$/.exec(name);
  if (mcp) {
    const [, server = '', tool = ''] = mcp;
    if (server === ANCILE_MCP_SERVER) {
      if (tool === 'memory_search')
        return { action: 'memory.read', resource: 'memory:all', tier: 'auto', destructive: false };
      if ((ANCILE_TOOLS as readonly string[]).includes(tool))
        return {
          action: 'knowledge.search',
          resource: ctx.notebookId ? `notebook:${ctx.notebookId}` : `workspace:${ctx.workspaceId}`,
          tier: 'auto',
          destructive: false,
        };
      const spec = ctx.hosted?.(tool);
      if (spec)
        return {
          action: spec.action,
          resource: spec.resource(args, { workspaceId: ctx.workspaceId }),
          tier: spec.tier,
          destructive: spec.destructive,
          hosted: spec.name,
        };
    }
    return {
      action: `mcp.${server}.${tool}`,
      resource: `mcp:${server}/${tool}`,
      tier: 'gated',
      destructive: false,
    };
  }
  if (AUTO.has(name))
    return {
      action: `claude_code.${name}`,
      resource: `claude_code:${name}`,
      tier: 'auto',
      destructive: false,
    };
  return {
    action: `claude_code.${name}`,
    resource: `claude_code:${name}`,
    tier: 'gated',
    destructive: false,
  };
}

/** The native form of a path, for comparing with the session folder. */
function resourcePathNative(raw: string, cwd: string): string {
  return isAbsolute(raw) || /^[a-zA-Z]:[\\/]/.test(raw) ? raw : resolve(cwd, raw);
}
