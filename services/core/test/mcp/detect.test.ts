/**
 * EH1e: MCP servers found in Codex, GitHub Copilot and Cursor. Fixtures only: a made-up home folder held in
 * memory, plus one real temporary folder to exercise the file reader. Never a real home.
 */
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { McpDetector, statusFrom } from '../../src/mcp/detect';

const norm = (p: string) => p.replace(/\\/g, '/').toLowerCase();

/** A made-up file system: path (with / separators) to text. */
function fs(files: Record<string, string>) {
  const m = new Map(Object.entries(files).map(([k, v]) => [norm(k), v]));
  const reads: string[] = [];
  return {
    reads,
    readText: async (p: string) => {
      reads.push(norm(p));
      return m.get(norm(p)) ?? null;
    },
  };
}

const HOME = '/home/fixture';

const CODEX_TOML = `
model = "gpt-5"

[mcp_servers.notes]
command = "npx"
args = ["-y", "@fixture/notes-mcp@1.2.3"]

[mcp_servers.notes.env]
NOTES_TOKEN = "fixture-token-aaaa1111"
LOG_LEVEL = "info"

[mcp_servers.docs]
url = "https://docs.example.test/mcp"
bearer_token = "fixture-bearer-bbbb2222"

[mcp_servers.signin]
url = "https://oauth.example.test/mcp"

[mcp_servers.signin.oauth]
client_id = "x"
client_secret = "fixture-client-secret-cccc3333"

[mcp_servers.passes]
command = "tool"
env_vars = ["FIXTURE_PASSTHROUGH"]

[projects."/work/trusted"]
trust_level = "trusted"

[projects."/work/untrusted"]
trust_level = "untrusted"
`;

const PROJECT_TRUSTED = `
[mcp_servers.projsrv]
command = "node"
args = ["server.js"]
`;
const PROJECT_UNTRUSTED = `
[mcp_servers.hidden]
command = "node"
args = ["evil.js"]
`;

describe('Codex', () => {
  it('uses its own report first, and says which servers belong to plugins and the built-in connectors', async () => {
    const files = fs({ [`${HOME}/.codex/config.toml`]: CODEX_TOML });
    const d = new McpDetector({
      home: HOME,
      env: {},
      readText: files.readText,
      codexStatus: async () => ({
        codexHome: `${HOME}/.codex`,
        list: {
          data: [
            { name: 'notes', runtimeStatus: 'connected', tools: { a: {}, b: {} } },
            { name: 'codex_apps', runtimeStatus: 'connected', tools: {} },
            {
              name: 'figma',
              pluginId: 'figma@openai',
              runtimeStatus: 'connected',
              httpOrigin: 'https://mcp.figma.test',
            },
          ],
        },
      }),
    });
    const r = await d.detect('codex');
    expect(r.via).toBe('status');
    expect(r.found).toBe(true);
    const by = Object.fromEntries(r.servers.map((s) => [s.name, s]));
    // Enriched from the file: how it starts and which values look secret (names only).
    expect(by.notes).toMatchObject({
      from: 'status',
      transport: 'stdio',
      status: 'connected',
      tools: 2,
      copyable: true,
    });
    expect(by.notes?.secret_keys).toEqual(['NOTES_TOKEN']);
    expect(by.codex_apps).toMatchObject({ from: 'builtin', copyable: false });
    expect(by.figma).toMatchObject({ from: 'plugin', copyable: false, transport: 'http' });
    // Servers only in the file (switched off, say) are listed too.
    expect(by.docs?.secret_keys).toEqual(['Authorization']);
    expect(by.signin).toMatchObject({ copyable: false });
    expect(by.signin?.note).toMatch(/OAuth/);
    expect(by.passes?.note).toMatch(/FIXTURE_PASSTHROUGH/);
  });

  it('falls back to the files when Codex cannot be asked, and says so', async () => {
    const files = fs({ [`${HOME}/.codex/config.toml`]: CODEX_TOML });
    const d = new McpDetector({
      home: HOME,
      env: {},
      readText: files.readText,
      codexStatus: async () => {
        throw new Error('spawn ENOENT');
      },
    });
    const r = await d.detect('codex');
    expect(r.via).toBe('config');
    expect(r.note).toMatch(/Codex did not answer/);
    expect(r.servers.map((s) => s.name).sort()).toEqual(['docs', 'notes', 'passes', 'signin']);
    expect(r.servers.every((s) => s.from === 'user')).toBe(true);
  });

  it('honours the home Codex reports at initialise, then CODEX_HOME, before ~/.codex', async () => {
    const files = fs({
      '/elsewhere/codex/config.toml': '[mcp_servers.fromreport]\ncommand = "a"',
      '/env/home/config.toml': '[mcp_servers.fromenv]\ncommand = "b"',
      [`${HOME}/.codex/config.toml`]: '[mcp_servers.fromdefault]\ncommand = "c"',
    });
    const asked = (extra: Partial<ConstructorParameters<typeof McpDetector>[0]>) =>
      new McpDetector({ home: HOME, readText: files.readText, ...extra });
    const a = await asked({
      env: { CODEX_HOME: '/env/home' },
      codexStatus: async () => ({ codexHome: '/elsewhere/codex', list: [] }),
    }).detect('codex');
    expect(a.servers.map((s) => s.name)).toContain('fromreport');
    // The report has no servers of its own, so the report is used and the files add theirs.
    expect(a.servers.map((s) => s.name)).not.toContain('fromenv');
    const b = await asked({ env: { CODEX_HOME: '/env/home' } }).detect('codex');
    expect(b.servers.map((s) => s.name)).toEqual(['fromenv']);
    const c = await asked({ env: {} }).detect('codex');
    expect(c.servers.map((s) => s.name)).toEqual(['fromdefault']);
  });

  it('reads a project file only when Codex trusts the folder', async () => {
    const files = fs({
      [`${HOME}/.codex/config.toml`]: CODEX_TOML,
      '/work/trusted/.codex/config.toml': PROJECT_TRUSTED,
      '/work/untrusted/.codex/config.toml': PROJECT_UNTRUSTED,
      '/work/unknown/.codex/config.toml': PROJECT_UNTRUSTED,
    });
    const d = new McpDetector({
      home: HOME,
      env: {},
      readText: files.readText,
      folders: async () => ['/work/trusted', '/work/untrusted', '/work/unknown'],
    });
    const r = await d.detect('codex');
    const names = r.servers.map((s) => s.name);
    expect(names).toContain('projsrv');
    expect(names).not.toContain('hidden');
    expect(r.servers.find((s) => s.name === 'projsrv')?.from).toBe('project');
    expect(r.note).toMatch(/2 project files were left out/);
    expect(r.note).toMatch(/untrusted/);
  });

  it('never returns a value: only the names of what looks secret', async () => {
    const files = fs({ [`${HOME}/.codex/config.toml`]: CODEX_TOML });
    const d = new McpDetector({ home: HOME, env: {}, readText: files.readText });
    const text = JSON.stringify(await d.detectAll());
    for (const v of ['fixture-token-aaaa1111', 'fixture-bearer-bbbb2222', 'fixture-client-secret-cccc3333'])
      expect(text).not.toContain(v);
  });

  it('marks a server already copied', async () => {
    const files = fs({ [`${HOME}/.codex/config.toml`]: CODEX_TOML });
    const d = new McpDetector({
      home: HOME,
      env: {},
      readText: files.readText,
      imported: async () => new Set(['codex:notes']),
    });
    const r = await d.detect('codex');
    expect(r.servers.find((s) => s.name === 'notes')?.imported).toBe(true);
    expect(r.servers.find((s) => s.name === 'docs')?.imported).toBe(false);
  });

  it('reads the status reply as the pinned schema defines it: the list is `data`', () => {
    expect(statusFrom(null)).toEqual([]);
    expect(statusFrom({ data: [{ name: 'a' }, { nope: 1 }, { name: 'a' }] }).map((s) => s.name)).toEqual([
      'a',
    ]);
    // A bare array, or the list under another key, is not the reply (EH1f).
    expect(statusFrom([{ name: 'a' }])).toEqual([]);
    expect(statusFrom({ servers: [{ name: 'a' }] })).toEqual([]);
  });
});

describe('GitHub Copilot and Cursor', () => {
  const COPILOT = JSON.stringify({
    mcpServers: {
      linear: {
        type: 'http',
        url: 'https://linear.example.test/mcp',
        headers: { Authorization: 'Bearer fixture-linear-1111' },
      },
      local: {
        type: 'local',
        command: 'uvx',
        args: ['fixture-mcp'],
        env: { API_KEY: 'fixture-key-2222', REGION: 'eu' },
      },
    },
  });
  const CURSOR = JSON.stringify({
    mcpServers: {
      figma: { command: 'npx', args: ['-y', 'figma-mcp'], env: { FIGMA_TOKEN: 'fixture-figma-3333' } },
    },
  });
  const CURSOR_PROJECT = JSON.stringify({
    mcpServers: { scratch: { url: 'https://s.example.test/sse', type: 'sse' } },
  });

  it('lists the Copilot CLI servers from its config folder, honouring COPILOT_HOME', async () => {
    const files = fs({
      [`${HOME}/.copilot/mcp-config.json`]: COPILOT,
      '/copilot/home/mcp-config.json': COPILOT,
    });
    const a = await new McpDetector({ home: HOME, env: {}, readText: files.readText }).detect('copilot');
    expect(a.found).toBe(true);
    expect(a.via).toBe('config');
    expect(a.servers.map((s) => [s.name, s.transport]).sort()).toEqual([
      ['linear', 'http'],
      ['local', 'stdio'],
    ]);
    expect(a.servers.find((s) => s.name === 'local')?.secret_keys).toEqual(['API_KEY']);
    expect(a.servers.find((s) => s.name === 'linear')?.secret_keys).toEqual(['Authorization']);
    const b = await new McpDetector({
      home: HOME,
      env: { COPILOT_HOME: '/copilot/home' },
      readText: files.readText,
    }).detect('copilot');
    expect(b.servers).toHaveLength(2);
    expect(files.reads).toContain('/copilot/home/mcp-config.json');
  });

  it('lists Cursor servers from the user file and the known project folders', async () => {
    const files = fs({ [`${HOME}/.cursor/mcp.json`]: CURSOR, '/work/app/.cursor/mcp.json': CURSOR_PROJECT });
    const r = await new McpDetector({
      home: HOME,
      env: {},
      readText: files.readText,
      folders: async () => ['/work/app', '/work/none'],
    }).detect('cursor');
    expect(r.servers.map((s) => [s.name, s.from, s.transport])).toEqual([
      ['figma', 'user', 'stdio'],
      ['scratch', 'project', 'sse'],
    ]);
  });

  it('says nothing was found when neither app has a list', async () => {
    const r = await new McpDetector({ home: HOME, env: {}, readText: fs({}).readText }).detect('cursor');
    expect(r).toMatchObject({ found: false, via: null, servers: [] });
  });

  it('survives a file that is not JSON or TOML', async () => {
    const files = fs({ [`${HOME}/.cursor/mcp.json`]: '{ nope', [`${HOME}/.codex/config.toml`]: 'x = = =' });
    const d = new McpDetector({ home: HOME, env: {}, readText: files.readText });
    expect((await d.detect('cursor')).servers).toEqual([]);
    expect((await d.detect('codex')).servers).toEqual([]);
  });
});

describe('the file reader', () => {
  let dir = '';
  afterEach(async () => {
    if (dir) await rm(dir, { recursive: true, force: true });
    dir = '';
  });

  it('reads a real fixture folder, and ignores a missing one', async () => {
    dir = await mkdtemp(join(tmpdir(), 'ancile-eh1e-'));
    await mkdir(join(dir, '.cursor'), { recursive: true });
    await writeFile(
      join(dir, '.cursor', 'mcp.json'),
      JSON.stringify({ mcpServers: { a: { command: 'x' } } }),
    );
    const r = await new McpDetector({ home: dir, env: {} }).detect('cursor');
    expect(r.servers.map((s) => s.name)).toEqual(['a']);
    const none = await new McpDetector({ home: join(dir, 'nowhere'), env: {} }).detect('copilot');
    expect(none.found).toBe(false);
  });
});
