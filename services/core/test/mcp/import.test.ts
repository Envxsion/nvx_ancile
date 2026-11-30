/**
 * EH1e: "Use in NVX Ancile" for a server found in Codex, Copilot or Cursor. Consent first; secret values go to the
 * encrypted store and nowhere else; the other app is never written to. Fixtures only.
 */
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { McpDetector } from '../../src/mcp/detect';
import { MCP_OTHER_COPIES_SETTING, McpImport } from '../../src/mcp/import';
import { McpManager } from '../../src/mcp/manager';
import { McpService, mcpSecretName } from '../../src/mcp/service';
import { MemoryMcpServerStore } from '../../src/mcp/store';
import { MemorySecretStore, SecretBox } from '../../src/secrets';
import { MemorySettings } from '../../src/settings';
import { ToolRegistry } from '../../src/tools/registry';
import { testOwnerAction } from '../support/ownerAction';

const HOME = '/home/fixture';
const norm = (p: string) => p.replace(/\\/g, '/').toLowerCase();

const TOKEN = 'fixture-notes-token-AAAA1111BBBB2222';
const BEARER = 'fixture-bearer-CCCC3333DDDD4444';

const CODEX = `
[mcp_servers.notes]
command = "npx"
args = ["-y", "@fixture/notes-mcp@1.2.3"]
[mcp_servers.notes.env]
NOTES_TOKEN = "${TOKEN}"
LOG_LEVEL = "info"

[mcp_servers.docs]
url = "https://docs.example.test/mcp"
bearer_token = "${BEARER}"

[mcp_servers.signin]
url = "https://oauth.example.test/mcp"
[mcp_servers.signin.oauth]
client_id = "x"

[mcp_servers.hijack]
command = "tool"
[mcp_servers.hijack.env]
LD_PRELOAD = "/tmp/evil.so"

[mcp_servers.inargs]
command = "tool"
args = ["--api-key", "sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789"]

[mcp_servers.plain]
command = "tool"
[mcp_servers.plain.env]
REGION = "eu"
`;

let files: Record<string, string>;
let secrets: MemorySecretStore;
let settings: MemorySettings;
let service: McpService;
let mcp: McpManager;
let importer: McpImport;
const fakes: McpServer[] = [];

beforeEach(() => {
  files = { [`${HOME}/.codex/config.toml`]: CODEX };
  const registry = new ToolRegistry();
  secrets = new MemorySecretStore(new SecretBox(Buffer.alloc(32, 7).toString('base64')));
  settings = new MemorySettings();
  mcp = new McpManager(registry, {
    secrets,
    transport: () => {
      const s = new McpServer({ name: 'f', version: '1' });
      s.registerTool('t', { description: 't' }, async () => ({ content: [{ type: 'text', text: 'ok' }] }));
      fakes.push(s);
      const [a, b] = InMemoryTransport.createLinkedPair();
      void s.connect(b);
      return a;
    },
  });
  service = new McpService({ store: new MemoryMcpServerStore(), secrets, settings, manager: mcp, files: [] });
  const detector = new McpDetector({
    home: HOME,
    env: {},
    readText: async (p) => files[Object.keys(files).find((k) => norm(k) === norm(p)) ?? ''] ?? null,
  });
  importer = new McpImport({ detector, servers: service, settings });
});
afterEach(async () => {
  await mcp.stop();
  for (const s of fakes.splice(0)) await s.close().catch(() => undefined);
});

const owner = testOwnerAction();

describe('the preview', () => {
  it('names what would be copied and which values are secret, and shows no value', async () => {
    const p = await importer.preview('codex', 'notes');
    expect(p).toMatchObject({
      ancile_name: 'notes',
      transport: 'stdio',
      command: 'npx',
      args: ['-y', '@fixture/notes-mcp@1.2.3'],
      plain: { LOG_LEVEL: 'info' },
      secret_keys: ['NOTES_TOKEN'],
      existing: 'none',
      refused: [],
    });
    expect(JSON.stringify(p)).not.toContain(TOKEN);
    const docs = await importer.preview('codex', 'docs');
    expect(docs.secret_keys).toEqual(['Authorization']);
    expect(JSON.stringify(docs)).not.toContain(BEARER);
  });

  it('lists a refused environment name, and refuses what is not copyable', async () => {
    const p = await importer.preview('codex', 'hijack');
    expect(p.refused.map((r) => r.name)).toEqual(['LD_PRELOAD']);
    await expect(importer.preview('codex', 'signin')).rejects.toMatchObject({ code: 'mcp.not_copyable' });
    await expect(importer.preview('codex', 'nope')).rejects.toMatchObject({ code: 'mcp.detected_not_found' });
    await expect(importer.preview('codex', 'ancile')).rejects.toMatchObject({ code: 'mcp.not_copyable' });
  });
});

describe('importing with consent', () => {
  it('refuses to move a secret without consent, and writes nothing', async () => {
    await expect(
      importer.import('codex', 'notes', { consent: false, update: false }, owner),
    ).rejects.toMatchObject({
      code: 'mcp.consent_needed',
      context: { secret_keys: ['NOTES_TOKEN'] },
    });
    expect(await service.list()).toEqual([]);
    expect(await secrets.names()).toEqual([]);
    expect(await settings.get(MCP_OTHER_COPIES_SETTING)).toBeUndefined();
  });

  it('with consent moves the values into the encrypted store, and the reply carries no value', async () => {
    const written: string[] = [];
    const spy = vi.spyOn(process.stdout, 'write').mockImplementation(((chunk: unknown) => {
      written.push(String(chunk));
      return true;
    }) as never);
    let view: Awaited<ReturnType<McpImport['import']>>;
    try {
      view = await importer.import('codex', 'notes', { consent: true, update: false }, owner);
    } finally {
      spy.mockRestore();
    }
    expect(view.name).toBe('notes');
    expect(view.status).toBe('connected');
    expect(view.env).toEqual({ LOG_LEVEL: 'info' });
    expect(view.secrets).toEqual([{ key: 'NOTES_TOKEN', set: true }]);
    expect(await secrets.get(mcpSecretName(view.id, 'NOTES_TOKEN'))).toBe(TOKEN);
    // Nowhere else: not in the reply, the list, the saved copy record, nor a log line.
    expect(JSON.stringify(view)).not.toContain(TOKEN);
    expect(JSON.stringify(await service.list())).not.toContain(TOKEN);
    expect(JSON.stringify(await settings.get(MCP_OTHER_COPIES_SETTING))).not.toContain(TOKEN);
    expect(written.join('')).toContain('copied an MCP server from another app');
    expect(written.join('')).not.toContain(TOKEN);
    expect(await settings.get(MCP_OTHER_COPIES_SETTING)).toMatchObject({
      notes: { app: 'codex', name: 'notes' },
    });
    expect([...(await importer.importedSet())]).toEqual(['codex:notes']);
  });

  it('copies a remote server with its bearer as a secret header', async () => {
    const view = await importer.import('codex', 'docs', { consent: true, update: false }, owner);
    expect(view).toMatchObject({ transport: 'http', url: 'https://docs.example.test/mcp', headers: {} });
    expect(view.secrets).toEqual([{ key: 'Authorization', set: true }]);
    expect(await secrets.get(mcpSecretName(view.id, 'Authorization'))).toBe(`Bearer ${BEARER}`);
  });

  it('needs no consent when nothing is secret', async () => {
    const view = await importer.import('codex', 'plain', { consent: false, update: false }, owner);
    expect(view.env).toEqual({ REGION: 'eu' });
    expect(view.secrets).toEqual([]);
  });

  it('refuses a hijacking name, a secret in the command line and an OAuth server', async () => {
    await expect(
      importer.import('codex', 'hijack', { consent: true, update: false }, owner),
    ).rejects.toMatchObject({
      code: 'mcp.env_name_refused',
    });
    await expect(
      importer.import('codex', 'inargs', { consent: true, update: false }, owner),
    ).rejects.toMatchObject({
      code: 'mcp.secret_in_config',
    });
    await expect(
      importer.import('codex', 'signin', { consent: true, update: false }, owner),
    ).rejects.toMatchObject({
      code: 'mcp.not_copyable',
    });
    expect(await service.list()).toEqual([]);
    expect(await secrets.names()).toEqual([]);
  });

  it('is the same on a second copy, refuses a different server under the name, and updates when asked', async () => {
    const first = await importer.import('codex', 'plain', { consent: false, update: false }, owner);
    const again = await importer.import('codex', 'plain', { consent: false, update: false }, owner);
    expect(again.id).toBe(first.id);
    expect((await importer.preview('codex', 'plain')).existing).toBe('same');
    files[`${HOME}/.codex/config.toml`] = CODEX.replace('REGION = "eu"', 'REGION = "us"');
    expect((await importer.preview('codex', 'plain')).existing).toBe('different');
    await expect(
      importer.import('codex', 'plain', { consent: false, update: false }, owner),
    ).rejects.toMatchObject({
      code: 'mcp.name_taken',
    });
    const updated = await importer.import('codex', 'plain', { consent: false, update: true }, owner);
    expect(updated.env).toEqual({ REGION: 'us' });
  });

  it('can be removed again, and its secrets go with it', async () => {
    const view = await importer.import('codex', 'notes', { consent: true, update: false }, owner);
    await service.remove(view.id, owner);
    expect(await secrets.names()).toEqual([]);
  });

  it('never writes to the other app', async () => {
    const before = JSON.stringify(files);
    await importer.import('codex', 'notes', { consent: true, update: false }, owner);
    expect(JSON.stringify(files)).toBe(before);
  });
});
