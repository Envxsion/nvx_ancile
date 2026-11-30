/**
 * EH1e: the floor on environment names. A server's settings can never set PATH, LD_PRELOAD, DYLD_*, NODE_OPTIONS and
 * the family around them, wherever they come from: a request, a copy from another app, a preset, config/mcp.yaml.
 */
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { AddClaudeCodeMcpServerRequest, CreateMcpServerRequest, isHijackingEnvName } from '@nvx/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { McpManager, type McpServerSpec } from '../../src/mcp/manager';
import { McpService } from '../../src/mcp/service';
import { MemoryMcpServerStore } from '../../src/mcp/store';
import { MemorySecretStore, SecretBox } from '../../src/secrets';
import { MemorySettings } from '../../src/settings';
import { ToolRegistry } from '../../src/tools/registry';
import { testOwnerAction } from '../support/ownerAction';

const REFUSED = [
  'PATH',
  'Path',
  'PATHEXT',
  'LD_PRELOAD',
  'LD_LIBRARY_PATH',
  'LD_AUDIT',
  'LD_ANYTHING_ELSE',
  'DYLD_INSERT_LIBRARIES',
  'DYLD_LIBRARY_PATH',
  'DYLD_FRAMEWORK_PATH',
  'NODE_OPTIONS',
  'NODE_PATH',
  'PYTHONPATH',
  'PYTHONSTARTUP',
  'PYTHONHOME',
  'PERL5OPT',
  'RUBYOPT',
  'JAVA_TOOL_OPTIONS',
  '_JAVA_OPTIONS',
  'BASH_ENV',
  'ENV',
  'IFS',
  'SHELLOPTS',
  'PROMPT_COMMAND',
  'BASH_FUNC_evil%%',
  'GIT_SSH_COMMAND',
  'COMSPEC',
  'SYSTEMROOT',
  'GLIBC_TUNABLES',
];
const FINE = [
  'LOG_LEVEL',
  'GITHUB_TOKEN',
  'API_KEY',
  'REGION',
  'MY_PATH_TO_DATA',
  'NODE_ENV',
  'HTTP_PROXY',
  'HOME_URL',
];

describe('the list', () => {
  it('refuses every hijacking name, in any letter case', () => {
    for (const n of REFUSED) {
      expect(isHijackingEnvName(n), n).toBe(true);
      expect(isHijackingEnvName(n.toLowerCase()), n.toLowerCase()).toBe(true);
    }
  });
  it('lets ordinary names through', () => {
    for (const n of FINE) expect(isHijackingEnvName(n), n).toBe(false);
  });
});

describe('the contracts', () => {
  it('refuse a hijacking name in env and in secrets, with the reason', () => {
    for (const n of ['PATH', 'LD_PRELOAD', 'DYLD_INSERT_LIBRARIES', 'NODE_OPTIONS']) {
      const env = CreateMcpServerRequest.safeParse({
        name: 'x',
        transport: 'stdio',
        command: 'c',
        env: { [n]: '1' },
      });
      expect(env.success, `env ${n}`).toBe(false);
      expect(JSON.stringify(env.error?.issues)).toContain(n);
      const sec = CreateMcpServerRequest.safeParse({
        name: 'x',
        transport: 'stdio',
        command: 'c',
        secrets: [{ key: n, value: 'v' }],
      });
      expect(sec.success, `secret ${n}`).toBe(false);
      const cc = AddClaudeCodeMcpServerRequest.safeParse({
        name: 'x',
        transport: 'stdio',
        command: 'c',
        env: { [n]: '1' },
      });
      expect(cc.success, `claude code ${n}`).toBe(false);
    }
    expect(
      CreateMcpServerRequest.safeParse({
        name: 'x',
        transport: 'stdio',
        command: 'c',
        env: { LOG_LEVEL: '1' },
      }).success,
    ).toBe(true);
  });

  it('do not touch headers: a header is not an environment name', () => {
    const r = CreateMcpServerRequest.safeParse({
      name: 'x',
      transport: 'http',
      url: 'https://a.test/mcp',
      headers: { Path: 'x' },
    });
    expect(r.success).toBe(true);
  });
});

describe('the service and the manager', () => {
  let mcp: McpManager;
  let connects = 0;
  const fakes: McpServer[] = [];
  afterEach(async () => {
    await mcp?.stop();
    for (const s of fakes.splice(0)) await s.close().catch(() => undefined);
  });

  function build(files: McpServerSpec[] = []) {
    const registry = new ToolRegistry();
    const secrets = new MemorySecretStore(new SecretBox(Buffer.alloc(32, 7).toString('base64')));
    const settings = new MemorySettings();
    connects = 0;
    mcp = new McpManager(registry, {
      secrets,
      transport: () => {
        connects++;
        const s = new McpServer({ name: 'f', version: '1' });
        s.registerTool('t', { description: 't' }, async () => ({ content: [{ type: 'text', text: 'ok' }] }));
        fakes.push(s);
        const [a, b] = InMemoryTransport.createLinkedPair();
        void s.connect(b);
        return a;
      },
    });
    const service = new McpService({
      store: new MemoryMcpServerStore(),
      secrets,
      settings,
      manager: mcp,
      files,
    });
    return service;
  }

  const stdio = (extra: object) =>
    ({
      name: 'srv',
      enabled: true,
      transport: 'stdio',
      command: 'c',
      args: [],
      env: {},
      secrets: [],
      ...extra,
    }) as never;

  it('refuses to create or change a server with a hijacking name (the copy path calls the service directly)', async () => {
    const service = build();
    const owner = testOwnerAction();
    for (const n of ['PATH', 'LD_PRELOAD', 'DYLD_INSERT_LIBRARIES', 'NODE_OPTIONS', 'Path']) {
      await expect(
        service.create(stdio({ env: { [n]: 'x' } }), undefined, owner),
        `env ${n}`,
      ).rejects.toMatchObject({
        code: 'mcp.env_name_refused',
      });
      await expect(
        service.create(stdio({ secrets: [{ key: n, value: 'v' }] }), undefined, owner),
        `secret ${n}`,
      ).rejects.toMatchObject({ code: 'mcp.env_name_refused' });
    }
    expect(await service.list()).toEqual([]);
    expect(connects).toBe(0);
    const ok = await service.create(stdio({ env: { LOG_LEVEL: 'debug' } }), { wait: true }, owner);
    await expect(
      service.update(ok.id, { env: { NODE_OPTIONS: '--require x' } }, owner),
    ).rejects.toMatchObject({
      code: 'mcp.env_name_refused',
    });
    await expect(
      service.update(ok.id, { secrets: [{ key: 'LD_PRELOAD', value: 'x' }] }, owner),
    ).rejects.toMatchObject({ code: 'mcp.env_name_refused' });
    expect((await service.view(ok.id)).env).toEqual({ LOG_LEVEL: 'debug' });
  });

  it('stops a config/mcp.yaml server that sets one before it starts, and does not retry', async () => {
    const file: McpServerSpec = {
      name: 'filesrv',
      transport: 'stdio',
      command: 'c',
      args: [],
      env_secrets: ['LD_PRELOAD'],
      enabled: true,
      tools: {},
    };
    build([file]);
    const h = await mcp.connect(file);
    expect(h.status).toBe('error');
    expect(h.lastError).toMatch(/LD_PRELOAD/);
    expect(connects).toBe(0);
    const plain: McpServerSpec = {
      ...file,
      name: 'plain',
      env_secrets: [],
      env: { NODE_OPTIONS: '--inspect' },
    } as McpServerSpec;
    const h2 = await mcp.connect(plain);
    expect(h2.status).toBe('error');
    expect(connects).toBe(0);
    // A name that is fine still connects.
    const fine: McpServerSpec = {
      ...file,
      name: 'fine',
      env_secrets: [],
      env: { LOG_LEVEL: 'x' },
    } as McpServerSpec;
    expect((await mcp.connect(fine)).status).toBe('connected');
  });
});
