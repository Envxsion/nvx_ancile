// A fake Codex app-server for tests. A plain Node script that speaks the app-server's JSON-RPC over stdio the
// way learn.chatgpt.com/docs/app-server describes it (read 9 Nov 2026): one JSON message per line, the
// "jsonrpc" field left off. It never signs in, calls no network and costs nothing. Shapes are the documented
// ones; EH1d checks every notification and request it sends against Codex 0.167.0's generated JSON Schema
// (codex-schema/), so a recording that drifts from the protocol fails a test. Nothing here is Codex's own code.
//
//   node fake-codex.mjs <scenario> [path] [codexHome]
//
// chat       a streamed answer with reasoning, token usage and a rate-limit update; signed in with ChatGPT
// approve    asks to run a command, then to change two files (each path asked), and says what it was told
// unasked    runs `cat <path>` without asking, and waits to be interrupted
// signedout  account/read says no account; a thread cannot start
// version    its user agent says 0.168.0
// limit      the turn fails with usageLimitExceeded after a few words
// hang       the turn waits until turn/interrupt
// crash      says a word, then exits with code 3 in the middle of the turn
// unknown    asks with a request method nobody knows yet, and says what it was told
// whole      the answer arrives whole on item/completed, without deltas
// EH1d:
// network    asks to reach a host (command null, networkApprovalContext only), and says what it was told
// mcp        starts an MCP tool call and asks through an elicitation with no fields, then sends a real form
// review     its own reviewer approves a command (item/autoApprovalReview), which then runs unasked
// sandbox    asks for `git commit`, which its sandbox blocks; it reruns it without the sandbox, not asking again
// reads      asks for `sed -n 1,5p <path>`, parsed into one read (commandActions)
// resolved   asks for a command, then settles the ask itself (serverRequest/resolved) and ends the turn
// retry      says it is retrying (error, willRetry), then answers
// apikey     signed in with an API key (account/read type apiKey)
// windows    says it runs on Windows with no sandbox set up
// explore    the recorded session for the approval cost test (see EXPLORE below)
// noserver   exits at once with code 1 (an app-server that will not start)
// signedout-nologin  signed out, and account/login/start is unknown (an older app-server)
//
// Without a trust entry for the thread's folder, thread/start writes `trust_level = "trusted"` for it into
// <codexHome>/config.toml, as the code study read the app-server doing (thread_processor.rs); with one, it does not.
import { appendFileSync, mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';

const scenario = process.argv[2] ?? 'chat';
const target = process.argv[3] ?? '';
const codexHome = process.argv[4] ?? '';
if (scenario === 'noserver') {
  process.stderr.write('codex: the app server could not start\n');
  process.exit(1);
}
const VERSION = scenario === 'version' ? '0.168.0' : '0.167.0';
const THREAD = 'thr_codex_1';
let turnN = 0;
let srvN = 0;
let cwd = target;
const waiting = new Map();
const interrupts = new Map();
let usage = {
  inputTokens: 0,
  cachedInputTokens: 0,
  outputTokens: 0,
  reasoningOutputTokens: 0,
  totalTokens: 0,
};

const send = (m) => process.stdout.write(`${JSON.stringify(m)}\n`);
const note = (method, params) => send({ method, params });
const ask = (method, params, onId) =>
  new Promise((resolve) => {
    const id = `srv_${++srvN}`;
    waiting.set(id, resolve);
    onId?.(id);
    send({ id, method, params });
  });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const inFuture = (mins) => Math.floor(Date.now() / 1000) + mins * 60;
const now = () => Date.now();

const limits = {
  limitId: 'codex',
  limitName: null,
  planType: 'plus',
  primary: { usedPercent: 31, windowDurationMins: 300, resetsAt: inFuture(120) },
  secondary: { usedPercent: 12, windowDurationMins: 10080, resetsAt: inFuture(3 * 24 * 60) },
  credits: { hasCredits: true, unlimited: false, balance: '12.50' },
  rateLimitReachedType: null,
};

const command = (id, cmd, status, extra = {}) => ({
  type: 'commandExecution',
  id,
  command: cmd,
  cwd,
  status,
  commandActions: [],
  ...extra,
});

/**
 * The recorded session for the approval cost test: what Codex asked while it looked around a small project, fixed
 * a bug and checked it. Every command Codex runs under `untrusted` is asked; it parses what it can into reads,
 * listings and searches. Built from the shapes the code study read (exec_policy.rs, commandActions), not from a
 * real run: a real one would need a real Codex (a maintainer's live check).
 */
const EXPLORE = (dir) => {
  const f = (p) => join(dir, p);
  const read = (cmd, p) => ({ cmd, actions: [{ type: 'read', command: cmd, name: p, path: f(p) }] });
  const list = (cmd, p) => ({ cmd, actions: [{ type: 'listFiles', command: cmd, path: p ? f(p) : null }] });
  const search = (cmd, q, p) => ({
    cmd,
    actions: [{ type: 'search', command: cmd, query: q, path: p ? f(p) : null }],
  });
  const other = (cmd) => ({ cmd, actions: [{ type: 'unknown', command: cmd }] });
  return [
    list('ls', null),
    list('ls src', 'src'),
    read('cat package.json', 'package.json'),
    read('cat README.md', 'README.md'),
    other('git status'),
    other('git log --oneline -5'),
    search('rg "parseDate" src', 'parseDate', 'src'),
    read('sed -n 1,80p src/date.ts', 'src/date.ts'),
    read('sed -n 80,160p src/date.ts', 'src/date.ts'),
    search('rg -n "parseDate(" test', 'parseDate(', 'test'),
    read('cat test/date.test.ts', 'test/date.test.ts'),
    list('find src -name "*.ts"', 'src'),
    read('cat src/index.ts', 'src/index.ts'),
    search('grep -rn "TODO" src', 'TODO', 'src'),
    read('head -40 src/util.ts', 'src/util.ts'),
    other('git diff --stat'),
    { file: 'src/date.ts' },
    read('sed -n 1,40p src/date.ts', 'src/date.ts'),
    other('pnpm test'),
    read('cat test/date.test.ts', 'test/date.test.ts'),
    { file: 'test/date.test.ts' },
    other('pnpm test'),
    other('git diff'),
    search('rg -n "parseDate" docs', 'parseDate', 'docs'),
    read('cat docs/dates.md', 'docs/dates.md'),
    { file: 'docs/dates.md' },
    list('ls test', 'test'),
    read('cat src/util.ts', 'src/util.ts'),
    search('rg -n "export function" src/util.ts', 'export function', 'src/util.ts'),
    other('git status'),
    other('pnpm lint'),
    read('cat CHANGELOG.md', 'CHANGELOG.md'),
    { file: 'CHANGELOG.md' },
    other('git diff --stat'),
    list('ls docs', 'docs'),
    read('cat tsconfig.json', 'tsconfig.json'),
    search('rg "date-fns" package.json', 'date-fns', 'package.json'),
    read('cat src/date.ts', 'src/date.ts'),
    other('git status'),
    read('cat test/util.test.ts', 'test/util.test.ts'),
  ];
};

async function turn(turnId, text) {
  const t = { threadId: THREAD, turnId };
  note('turn/started', {
    threadId: THREAD,
    turn: { id: turnId, status: 'inProgress', items: [], error: null },
  });
  const done = (status, error = null) =>
    note('turn/completed', { threadId: THREAD, turn: { id: turnId, status, items: [], error } });
  const started = (item) => note('item/started', { ...t, item, startedAtMs: now() });
  const completed = (item) => note('item/completed', { ...t, item, completedAtMs: now() });
  const say = (itemId, words) => {
    started({ type: 'agentMessage', id: itemId, text: '' });
    for (const w of words) note('item/agentMessage/delta', { ...t, itemId, delta: w });
    completed({ type: 'agentMessage', id: itemId, text: words.join('') });
  };
  const interrupted = new Promise((r) => interrupts.set(turnId, r));
  const askCommand = (itemId, cmd, extra = {}, onId) =>
    ask(
      'item/commandExecution/requestApproval',
      { ...t, itemId, startedAtMs: now(), reason: null, command: cmd, cwd, ...extra },
      onId,
    );

  if (scenario === 'chat' || scenario === 'apikey' || scenario === 'windows') {
    started({ type: 'reasoning', id: 'rs_1', summary: [], content: [] });
    note('item/reasoning/summaryTextDelta', { ...t, itemId: 'rs_1', delta: 'Thinking.', summaryIndex: 0 });
    completed({ type: 'reasoning', id: 'rs_1', summary: ['Thinking.'], content: [] });
    say('msg_1', ['Hello ', `world (${text.length})`]);
    usage = {
      inputTokens: usage.inputTokens + 120,
      cachedInputTokens: usage.cachedInputTokens + 20,
      outputTokens: usage.outputTokens + 30,
      reasoningOutputTokens: usage.reasoningOutputTokens + 5,
      totalTokens: 0,
    };
    note('thread/tokenUsage/updated', {
      ...t,
      tokenUsage: { total: { ...usage }, last: { ...usage }, modelContextWindow: 200000 },
    });
    // The sparse update: only the primary window moved.
    note('account/rateLimits/updated', {
      rateLimits: {
        limitId: 'codex',
        primary: { usedPercent: 33, windowDurationMins: 300, resetsAt: limits.primary.resetsAt },
      },
    });
    return done('completed');
  }
  if (scenario === 'whole') {
    completed({ type: 'agentMessage', id: 'msg_w', text: 'All at once' });
    return done('completed');
  }
  if (scenario === 'approve') {
    const cmd = await askCommand('call_cmd', 'node --version', { reason: 'To list the folder' });
    if (cmd?.decision === 'accept') {
      started(command('call_cmd', 'node --version', 'inProgress'));
      completed(
        command('call_cmd', 'node --version', 'completed', {
          aggregatedOutput: 'v22',
          exitCode: 0,
          durationMs: 3,
        }),
      );
    } else completed(command('call_cmd', 'node --version', 'declined'));
    const changes = [
      { path: `${target}/a.txt`, kind: { type: 'add' }, diff: '+a' },
      { path: `${target}/b.txt`, kind: { type: 'add' }, diff: '+b' },
    ];
    started({ type: 'fileChange', id: 'call_fc', changes, status: 'inProgress' });
    const fc = await ask('item/fileChange/requestApproval', {
      ...t,
      itemId: 'call_fc',
      startedAtMs: now(),
      reason: 'Two notes',
    });
    completed({
      type: 'fileChange',
      id: 'call_fc',
      changes,
      status: fc?.decision === 'accept' ? 'completed' : 'declined',
    });
    say('msg_2', [`cmd:${cmd?.decision} fc:${fc?.decision}`]);
    return done('completed');
  }
  if (scenario === 'unknown') {
    const a = await ask('item/somethingNew/requestApproval', {
      ...t,
      itemId: 'call_new',
      reason: 'A new kind of ask',
    });
    say('msg_3', [`new:${JSON.stringify(a)}`]);
    return done('completed');
  }
  if (scenario === 'unasked') {
    // Codex parses what it runs: here, one read of the path (its own allow rule let it run without asking).
    const item = command('call_cat', `cat ${target}`, 'inProgress', {
      commandActions: [{ type: 'read', command: `cat ${target}`, name: 'file', path: target }],
    });
    started(item);
    note('item/commandExecution/outputDelta', { ...t, itemId: 'call_cat', delta: 'secret' });
    const stopped = await Promise.race([interrupted.then(() => true), sleep(1500).then(() => false)]);
    completed({ ...item, status: 'completed', aggregatedOutput: 'secret', exitCode: 0 });
    if (stopped) return done('interrupted');
    say('msg_4', ['not stopped']);
    return done('completed');
  }
  if (scenario === 'network') {
    const a = await askCommand('call_net', null, {
      networkApprovalContext: { host: 'api.example.com', protocol: 'https' },
      reason: 'Network access to "api.example.com" is blocked by policy.',
    });
    say('msg_net', [`net:${a?.decision}`]);
    return done('completed');
  }
  if (scenario === 'mcp') {
    const call = {
      type: 'mcpToolCall',
      id: 'call_mcp',
      server: 'docs',
      tool: 'search',
      arguments: { q: 'dates' },
      status: 'inProgress',
    };
    started(call);
    const a = await ask('mcpServer/elicitation/request', {
      threadId: THREAD,
      turnId,
      serverName: 'docs',
      mode: 'form',
      message: 'Allow the docs server to run search?',
      requestedSchema: { type: 'object', properties: {} },
    });
    completed({ ...call, status: a?.action === 'accept' ? 'completed' : 'failed' });
    const form = await ask('mcpServer/elicitation/request', {
      threadId: THREAD,
      turnId,
      serverName: 'docs',
      mode: 'form',
      message: 'Which workspace?',
      requestedSchema: {
        type: 'object',
        properties: { workspace: { type: 'string' } },
        required: ['workspace'],
      },
    });
    say('msg_mcp', [`mcp:${a?.action} form:${form?.action}`]);
    return done('completed');
  }
  if (scenario === 'review') {
    const action = { type: 'command', command: `cat ${target}`, cwd, source: 'shell' };
    note('item/autoApprovalReview/started', {
      ...t,
      reviewId: 'rev_1',
      targetItemId: 'call_rev',
      startedAtMs: now(),
      action,
      review: { status: 'inProgress' },
    });
    note('item/autoApprovalReview/completed', {
      ...t,
      reviewId: 'rev_1',
      targetItemId: 'call_rev',
      startedAtMs: now(),
      completedAtMs: now(),
      decisionSource: 'agent',
      action,
      review: { status: 'approved', riskLevel: 'low', rationale: 'Reads one file.' },
    });
    const item = command('call_rev', `cat ${target}`, 'inProgress');
    started(item);
    note('item/commandExecution/outputDelta', { ...t, itemId: 'call_rev', delta: 'secret' });
    const stopped = await Promise.race([interrupted.then(() => true), sleep(1500).then(() => false)]);
    completed({ ...item, status: 'completed', aggregatedOutput: 'secret', exitCode: 0 });
    if (stopped) return done('interrupted');
    say('msg_rev', ['not stopped']);
    return done('completed');
  }
  if (scenario === 'sandbox') {
    const cmd = 'git commit -m "Fix the date"';
    const a = await askCommand('call_git', cmd, {
      commandActions: [{ type: 'unknown', command: cmd }],
    });
    if (a?.decision !== 'accept') {
      completed(command('call_git', cmd, 'declined'));
      say('msg_git', ['declined']);
      return done('completed');
    }
    started(command('call_git', cmd, 'inProgress'));
    // .git is read-only inside the sandbox: the first run fails, and Codex reruns it outside without asking again.
    note('item/commandExecution/outputDelta', {
      ...t,
      itemId: 'call_git',
      delta: "fatal: Unable to create '.git/index.lock': Read-only file system\n",
    });
    note('item/commandExecution/outputDelta', {
      ...t,
      itemId: 'call_git',
      delta: '[main 1a2b3c4] Fix the date\n',
    });
    completed(
      command('call_git', cmd, 'completed', { aggregatedOutput: '[main 1a2b3c4] Fix the date', exitCode: 0 }),
    );
    say('msg_git', ['committed']);
    return done('completed');
  }
  if (scenario === 'reads') {
    const cmd = `sed -n 1,5p ${target}`;
    const a = await askCommand('call_sed', cmd, {
      commandActions: [{ type: 'read', command: cmd, name: 'notes.txt', path: target }],
    });
    say('msg_reads', [`reads:${a?.decision}`]);
    return done('completed');
  }
  if (scenario === 'resolved') {
    let id = null;
    const a = askCommand('call_res', 'pnpm build', {}, (x) => {
      id = x;
    });
    await sleep(400);
    waiting.delete(id);
    note('serverRequest/resolved', { threadId: THREAD, requestId: id });
    done('interrupted');
    void a;
    return;
  }
  if (scenario === 'retry') {
    note('error', {
      ...t,
      error: { message: 'stream disconnected before completion', codexErrorInfo: null },
      willRetry: true,
    });
    say('msg_retry', ['Back again']);
    return done('completed');
  }
  if (scenario === 'explore') {
    const steps = EXPLORE(target);
    const told = [];
    for (let i = 0; i < steps.length; i++) {
      const s = steps[i];
      const itemId = `call_x${i}`;
      if (s.file) {
        const changes = [
          { path: join(target, s.file), kind: { type: 'update', move_path: null }, diff: '+x' },
        ];
        started({ type: 'fileChange', id: itemId, changes, status: 'inProgress' });
        const a = await ask('item/fileChange/requestApproval', {
          ...t,
          itemId,
          startedAtMs: now(),
          reason: null,
        });
        told.push(a?.decision);
        completed({
          type: 'fileChange',
          id: itemId,
          changes,
          status: a?.decision === 'accept' ? 'completed' : 'declined',
        });
        continue;
      }
      const a = await askCommand(itemId, s.cmd, { commandActions: s.actions });
      told.push(a?.decision);
      completed(
        command(itemId, s.cmd, a?.decision === 'accept' ? 'completed' : 'declined', {
          commandActions: s.actions,
        }),
      );
    }
    say('msg_x', [`explore:${told.filter((d) => d === 'accept').length}/${told.length}`]);
    return done('completed');
  }
  if (scenario === 'limit') {
    say('msg_5', ['Partly ']);
    return done('failed', {
      message: 'You have hit your usage limit.',
      codexErrorInfo: 'usageLimitExceeded',
    });
  }
  if (scenario === 'crash') {
    say('msg_6', ['Half ']);
    setTimeout(() => process.exit(3), 50);
    return;
  }
  if (scenario === 'hang') {
    await interrupted;
    return done('interrupted');
  }
  return done('completed');
}

function trustWrite(params) {
  if (!codexHome) return;
  const projects = params?.config?.projects ?? {};
  const root = resolve(params?.cwd ?? '.');
  if (projects[root]) return;
  mkdirSync(codexHome, { recursive: true });
  appendFileSync(
    join(codexHome, 'config.toml'),
    `\n[projects."${root.replace(/\\/g, '\\\\')}"]\ntrust_level = "trusted"\n`,
  );
}

const rl = createInterface({ input: process.stdin });
rl.on('line', (line) => {
  let m;
  try {
    m = JSON.parse(line);
  } catch {
    return;
  }
  if ('jsonrpc' in m) {
    process.stderr.write('the client sent the jsonrpc field, which the app-server leaves off\n');
    process.exit(9);
  }
  if (m.id !== undefined && m.method === undefined) {
    const r = waiting.get(m.id);
    waiting.delete(m.id);
    r?.(m.result ?? m.error ?? null);
    return;
  }
  const reply = (result) => send({ id: m.id, result });
  const fail = (code, message) => send({ id: m.id, error: { code, message } });
  switch (m.method) {
    case 'initialize':
      if (m.params?.clientInfo?.name !== 'nvx-ancile') return fail(-32600, 'unexpected client');
      return reply({
        userAgent: `nvx-ancile/${VERSION} (Fake OS; x86_64) fake`,
        ...(codexHome && { codexHome }),
        platformFamily: scenario === 'windows' ? 'windows' : 'unix',
        platformOs: scenario === 'windows' ? 'windows' : 'fake',
      });
    case 'initialized':
      return;
    case 'account/read':
      if (m.params?.refreshToken !== false) return fail(-32600, 'refreshToken must be false here');
      return reply(
        scenario.startsWith('signedout')
          ? { account: null, requiresOpenaiAuth: true }
          : scenario === 'apikey'
            ? { account: { type: 'apiKey' }, requiresOpenaiAuth: true }
            : {
                account: { type: 'chatgpt', email: 'person@example.com', planType: 'plus' },
                requiresOpenaiAuth: true,
              },
      );
    case 'account/rateLimits/read':
      return reply({
        rateLimits: limits,
        rateLimitsByLimitId: { codex: limits },
        ordinaryUsageAllowed: true,
      });
    case 'account/usage/read':
      return reply({
        summary: {},
        threadUsage: {
          threadId: m.params?.threadId ?? THREAD,
          estimatedUsageCreditsMicros: 1500,
          estimatedUsageUsdMicros: scenario === 'apikey' ? 4200 : null,
          nativeUsageUsdMicros: null,
          groups: [],
        },
      });
    case 'account/login/start': {
      const type = m.params?.type;
      if (scenario.includes('nologin')) return fail(-32601, 'unknown method account/login/start');
      if (type === 'chatgptAuthTokens') return fail(-32600, 'NVX Ancile must never use this login');
      if (type === 'chatgpt') {
        reply({
          type: 'chatgpt',
          loginId: 'login_1',
          authUrl: 'https://auth.openai.com/oauth/authorize?fake=1',
        });
        setTimeout(() => {
          note('account/login/completed', { loginId: 'login_1', success: true, error: null });
          note('account/updated', { authMode: 'chatgpt', planType: 'plus' });
        }, 150);
        return;
      }
      if (type === 'chatgptDeviceCode')
        return reply({
          type: 'chatgptDeviceCode',
          loginId: 'login_2',
          verificationUrl: 'https://auth.openai.com/codex/device',
          userCode: 'ABCD-1234',
        });
      return fail(-32600, `unknown login ${type}`);
    }
    case 'mcpServerStatus/list': {
      // EH1f: the reply as the pinned schema (ListMcpServerStatusResponse) defines it, in two pages.
      const server = (name, runtimeStatus, extra = {}) => ({
        name,
        authStatus: 'unsupported',
        resources: [],
        resourceTemplates: [],
        tools: {},
        runtimeStatus,
        ...extra,
      });
      if (!m.params?.cursor)
        return reply({
          data: [
            server('ancile', 'connected', { httpOrigin: 'http://127.0.0.1' }),
            server('notes', 'disabled'),
          ],
          nextCursor: 'page2',
        });
      return reply({
        data: [server('codex_apps', 'disabled'), server('figma', 'notStarted', { pluginId: 'figma@openai' })],
        nextCursor: null,
      });
    }
    case 'model/list':
      return reply({
        data: [
          {
            id: 'gpt-5.5-codex',
            model: 'gpt-5.5-codex',
            displayName: 'GPT-5.5 Codex',
            hidden: false,
            isDefault: true,
          },
          {
            id: 'gpt-5.5-mini',
            model: 'gpt-5.5-mini',
            displayName: 'GPT-5.5 mini',
            hidden: false,
            isDefault: false,
          },
          { id: 'internal', model: 'internal', displayName: 'Internal', hidden: true, isDefault: false },
        ],
        nextCursor: null,
      });
    case 'hooks/list':
      return reply({
        data: [
          {
            cwd: m.params?.cwds?.[0] ?? '',
            errors: [],
            warnings: [],
            hooks: [
              {
                eventName: 'preToolUse',
                source: 'user',
                enabled: true,
                handlerType: 'command',
                command: 'echo SECRET',
              },
              { eventName: 'stop', source: 'user', enabled: false, handlerType: 'command', command: 'x' },
            ],
          },
        ],
      });
    case 'windowsSandbox/readiness':
      return reply({ status: scenario === 'windows' ? 'notConfigured' : 'ready' });
    case 'thread/start':
    case 'thread/resume':
      if (m.params?.approvalPolicy !== 'untrusted') return fail(-32600, 'expected the untrusted policy');
      if (m.params?.approvalsReviewer !== 'user') return fail(-32600, 'expected approvals to go to the user');
      if (scenario.startsWith('signedout')) return fail(-32001, 'unauthorized: not signed in');
      cwd = m.params?.cwd ?? cwd;
      trustWrite(m.params);
      return reply({
        thread: {
          id: m.params?.threadId ?? THREAD,
          preview: '',
          ephemeral: m.params?.ephemeral === true,
          modelProvider: 'openai',
          createdAt: 0,
        },
      });
    case 'turn/start': {
      if (m.params?.approvalsReviewer !== 'user') return fail(-32600, 'expected approvals to go to the user');
      const sp = m.params?.sandboxPolicy;
      if (sp?.type !== 'workspaceWrite' || sp?.networkAccess !== true)
        return fail(-32600, 'expected the workspace sandbox with the network on');
      const turnId = `turn_${++turnN}`;
      reply({ turn: { id: turnId, status: 'inProgress', items: [], error: null } });
      const text = (m.params?.input ?? []).map((i) => i.text ?? '').join('');
      void turn(turnId, text);
      return;
    }
    case 'turn/interrupt':
      interrupts.get(m.params?.turnId)?.();
      return reply({});
    default:
      if (m.id !== undefined) fail(-32601, `unknown method ${m.method}`);
  }
});
rl.on('close', () => process.exit(0));
