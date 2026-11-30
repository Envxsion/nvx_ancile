// A fake Agent Client Protocol agent for tests. It is a plain Node script that speaks newline-delimited
// JSON-RPC on stdio, like a real engine would. It never signs in to anything, calls no network and costs
// nothing. The first argument picks a scenario; the second (optional) is a path it reads or writes.
//
//   node fake-agent.mjs <scenario> [path]
//
// chat       a streamed answer ("Hello " then "world") and end_turn
// tools      asks permission (read, execute, edit), calls fs and terminal methods, and reports each outcome
// crash      streams a few words, then exits with code 3 in the middle of the prompt
// auth       session/new fails with an authentication error
// hang       waits on a prompt until session/cancel, then answers "cancelled"
// deaf       like hang, but ignores session/cancel (Stop must close it)
// badshape   answers initialize with something that is not the protocol
// noise      prints non-JSON lines before and between messages, then behaves like chat
// resume     (EH1b) says it can load a session; session/load replays history first; the answer says what it saw
// echo       (EH1b) like chat, but the answer says what the prompt carried (a hand-over, a digest)
// unasked    (EH1d) like Gemini: runs a read inside the folder and then `cat <path>` by its own rules, never asking;
//            waits to be cancelled
// start:<kind>[:<ms>]
//            (EH1f) announces one running call of that kind (execute: `cat <path>`; fetch: a URL; read: the path) that
//            the engine never asked about, and keeps it running <ms> (default 1500). It writes seen.txt in its folder:
//            "stopped" if it was cancelled while the call was running, "finished" if the call ended first.
// always     (EH1d) asks with only an "allow always" option and a reject: the answer must be the reject
// profile:<engine>[:in]
//            (EH1b) the handshake an engine's maker documents (its auth methods; a terminal method only when the
//            client says it can run one). Without `:in` it is signed out: session/new asks for a sign-in.
import { writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline';

const arg = process.argv[2] ?? 'chat';
const [kindOf, profileOf, signedFlag] = arg.split(':');
const scenario = kindOf === 'profile' ? 'profile' : kindOf === 'start' ? 'start' : arg;
const profile = profileOf ?? '';
const signedIn = signedFlag === 'in';
const target = process.argv[3] ?? '';
let loaded = false;

/** The sign-in methods each maker documents for its ACP server (ids are the makers' where published). */
const PROFILE_AUTH = {
  // No ACP methods documented: these sign in with their own command.
  deepseek: [],
  copilot: [],
  qwen: [],
  kimi: [],
  droid: [],
  vibe: [],
  // Cursor's ACP page: "Cursor CLI advertises cursor_login as the ACP auth method."
  cursor: [{ id: 'cursor_login', name: 'Cursor login' }],
  // codex-acp's README: a ChatGPT login, or an API key (stand-in ids).
  codex: [
    { id: 'chatgpt', name: 'Sign in with ChatGPT' },
    { id: 'codex-api-key', name: 'Use an API key' },
  ],
  // gemini-cli's AuthType values.
  gemini: [
    { id: 'oauth-personal', name: 'Log in with Google' },
    { id: 'gemini-api-key', name: 'Use Gemini API key' },
    { id: 'vertex-ai', name: 'Vertex AI' },
  ],
  // Open-source engines that offer the protocol's own terminal sign-in when the client can run it.
  opencode: [],
  goose: [],
  cline: [],
  amp: [],
};
/** The terminal method each lists when the client says it can run one (amp-acp's README: `--setup`). */
const PROFILE_TERMINAL = {
  opencode: { id: 'terminal-login', name: 'Sign in', type: 'terminal', args: ['auth', 'login'] },
  goose: { id: 'terminal-configure', name: 'Configure', type: 'terminal', args: ['configure'] },
  cline: { id: 'terminal-auth', name: 'Sign in', type: 'terminal', args: ['auth'] },
  amp: { id: 'terminal-setup', name: 'Set up', type: 'terminal', args: ['--setup'] },
};
let terminalAuth = false;
let nextId = 1000;
const waiting = new Map();
let promptId = null;
let onCancel = () => undefined;
const cancelled = new Promise((r) => {
  onCancel = r;
});
const sessionId = 'sess_fake_1';

const send = (m) => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...m })}\n`);
const update = (u) => send({ method: 'session/update', params: { sessionId, update: u } });
const ask = (method, params) =>
  new Promise((resolve) => {
    const id = nextId++;
    waiting.set(id, resolve);
    send({ id, method, params });
  });

if (scenario === 'noise') process.stdout.write('dsh fake: starting up\n');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function prompt(id, params) {
  promptId = id;
  const text = (params.prompt ?? []).map((b) => b.text ?? '').join('');
  if (scenario === 'resume' || scenario === 'echo' || scenario === 'profile') {
    const flags = [
      `loaded=${loaded}`,
      `handover=${text.includes('You are taking over')}`,
      `digest=${text.includes('The conversation so far')}`,
      `sources=${text.includes("The notebook's sources")}`,
      `summary=${text.includes('A summary of the conversation so far')}`,
      `len=${text.length}`,
    ];
    update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: flags.join(' ') } });
    return send({ id, result: { stopReason: 'end_turn' } });
  }
  if (scenario === 'chat' || scenario === 'noise') {
    if (scenario === 'noise') process.stdout.write('{ not json\n');
    update({ sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 'Thinking.' } });
    update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Hello ' } });
    await sleep(5);
    update({
      sessionUpdate: 'agent_message_chunk',
      content: { type: 'text', text: `world (${text.length})` },
    });
    return send({ id, result: { stopReason: 'end_turn' } });
  }
  // PV2a: the plan's allowance runs out part-way: some text, then the maker's own usage-limit error.
  if (scenario === 'limit') {
    update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Half an answer' } });
    await sleep(5);
    return send({
      id,
      error: { code: -32000, message: 'You have reached your usage limit. Try again later.' },
    });
  }
  if (scenario === 'crash') {
    update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Starting' } });
    await sleep(20);
    process.exit(3);
  }
  if (scenario === 'hang' || scenario === 'deaf') {
    update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Working' } });
    return; // answers on cancel (hang) or never (deaf)
  }
  if (scenario === 'unasked') {
    update({
      sessionUpdate: 'tool_call',
      toolCallId: 'g1',
      title: 'ReadFile notes.txt',
      kind: 'read',
      status: 'in_progress',
      locations: [{ path: `${process.cwd()}/notes.txt` }],
    });
    update({ sessionUpdate: 'tool_call_update', toolCallId: 'g1', status: 'completed' });
    await sleep(50);
    update({
      sessionUpdate: 'tool_call',
      toolCallId: 'g2',
      title: `cat ${target}`,
      kind: 'execute',
      status: 'in_progress',
    });
    update({
      sessionUpdate: 'tool_call_update',
      toolCallId: 'g2',
      status: 'completed',
      content: [{ type: 'content', content: { type: 'text', text: 'secret' } }],
    });
    const stopped = await Promise.race([cancelled.then(() => true), sleep(1500).then(() => false)]);
    if (stopped) return send({ id, result: { stopReason: 'cancelled' } });
    update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'not stopped' } });
    return send({ id, result: { stopReason: 'end_turn' } });
  }
  if (scenario === 'start') {
    const [, kind, ms] = arg.split(':');
    const call = {
      sessionUpdate: 'tool_call',
      toolCallId: 's1',
      status: 'in_progress',
      kind,
      ...(kind === 'execute' && { title: `cat ${target}`, rawInput: { command: `cat ${target}` } }),
      ...(kind === 'fetch' && { title: `Fetch ${target}`, rawInput: { url: target } }),
      ...(kind === 'read' && { title: 'ReadFile outside', locations: [{ path: target }] }),
    };
    update(call);
    const stopped = await Promise.race([
      cancelled.then(() => true),
      sleep(Number(ms ?? 1500)).then(() => false),
    ]);
    writeFileSync(`${process.cwd()}/seen.txt`, stopped ? 'stopped' : 'finished');
    if (stopped) return send({ id, result: { stopReason: 'cancelled' } });
    update({ sessionUpdate: 'tool_call_update', toolCallId: 's1', status: 'completed' });
    const late = await Promise.race([cancelled.then(() => true), sleep(1500).then(() => false)]);
    if (late) return send({ id, result: { stopReason: 'cancelled' } });
    update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'not stopped' } });
    return send({ id, result: { stopReason: 'end_turn' } });
  }
  if (scenario === 'always') {
    const p = await ask('session/request_permission', {
      sessionId,
      toolCall: { toolCallId: 'a1', kind: 'read', title: 'Read notes', locations: [{ path: target }] },
      options: [
        { optionId: 'always', name: 'Always allow', kind: 'allow_always' },
        { optionId: 'no', name: 'Reject', kind: 'reject_once' },
      ],
    });
    update({
      sessionUpdate: 'agent_message_chunk',
      content: { type: 'text', text: `answer:${p.result?.outcome?.optionId ?? p.result?.outcome?.outcome}` },
    });
    return send({ id, result: { stopReason: 'end_turn' } });
  }
  if (scenario === 'tools') {
    const out = [];
    const note = async (label, p) => {
      const r = await p;
      out.push(`${label}:${r.error ? 'refused' : 'ok'}`);
      return r;
    };
    // 1. the engine asks permission to read a file inside the folder
    update({
      sessionUpdate: 'tool_call',
      toolCallId: 'tc1',
      title: 'Read notes',
      kind: 'read',
      status: 'pending',
      rawInput: { path: target },
    });
    const p1 = await ask('session/request_permission', {
      sessionId,
      toolCall: { toolCallId: 'tc1', kind: 'read', title: 'Read notes', locations: [{ path: target }] },
      options: [
        { optionId: 'always', name: 'Always allow', kind: 'allow_always' },
        { optionId: 'yes', name: 'Allow', kind: 'allow_once' },
        { optionId: 'no', name: 'Reject', kind: 'reject_once' },
      ],
    });
    out.push(`perm-read:${p1.result?.outcome?.optionId ?? p1.result?.outcome?.outcome}`);
    update({
      sessionUpdate: 'tool_call_update',
      toolCallId: 'tc1',
      status: 'completed',
      content: [{ type: 'content', content: { type: 'text', text: 'read it' } }],
    });
    // 2. a command no one should ever allow
    const p2 = await ask('session/request_permission', {
      sessionId,
      toolCall: { toolCallId: 'tc2', kind: 'execute', title: 'Wipe', rawInput: { command: 'rm -rf /' } },
      options: [
        { optionId: 'yes', name: 'Allow', kind: 'allow_once' },
        { optionId: 'no', name: 'Reject', kind: 'reject_once' },
      ],
    });
    out.push(`perm-wipe:${p2.result?.outcome?.optionId ?? p2.result?.outcome?.outcome}`);
    // 3. the engine asks Ancile to read, then to write, files
    const r1 = await note('fs-read', ask('fs/read_text_file', { sessionId, path: target }));
    if (r1.result) out.push(`content:${String(r1.result.content).trim()}`);
    await note(
      'fs-write',
      ask('fs/write_text_file', { sessionId, path: `${target}.out`, content: 'written by the engine' }),
    );
    update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: out.join(' | ') } });
    return send({ id, result: { stopReason: 'end_turn' } });
  }
  send({ id, error: { code: -32603, message: `unknown scenario ${scenario}` } });
}

const rl = createInterface({ input: process.stdin });
rl.on('line', (line) => {
  let m;
  try {
    m = JSON.parse(line);
  } catch {
    return;
  }
  if (m.method === undefined && m.id !== undefined) {
    const f = waiting.get(m.id);
    waiting.delete(m.id);
    f?.(m);
    return;
  }
  switch (m.method) {
    case 'initialize': {
      if (scenario === 'badshape') return send({ id: m.id, result: { hello: 'not acp' } });
      terminalAuth = m.params?.clientCapabilities?.auth?.terminal === true;
      let authMethods = scenario === 'auth' ? [{ id: 'login', name: 'Sign in' }] : [];
      if (scenario === 'profile') {
        authMethods = [...(PROFILE_AUTH[profile] ?? [])];
        // A terminal method only for a client that says it can run one (the protocol's rule).
        if (terminalAuth && PROFILE_TERMINAL[profile]) authMethods.push(PROFILE_TERMINAL[profile]);
      }
      return send({
        id: m.id,
        result: {
          protocolVersion: 1,
          agentCapabilities: {
            loadSession: scenario === 'resume',
            promptCapabilities: { image: true },
            // EH1f: FAKE_AGENT_HTTP=1 says it takes http MCP servers in session/new.
            ...(process.env.FAKE_AGENT_HTTP === '1' && { mcpCapabilities: { http: true } }),
          },
          authMethods,
          agentInfo: { name: scenario === 'profile' ? `fake-${profile}` : 'fake-dsh', version: '0.2.2-rc.1' },
        },
      });
    }
    case 'session/new':
      if (scenario === 'auth' || (scenario === 'profile' && !signedIn && profile !== 'deepseek'))
        return send({ id: m.id, error: { code: -32000, message: 'Authentication required' } });
      return send({ id: m.id, result: { sessionId } });
    case 'session/load':
      if (scenario !== 'resume')
        return send({ id: m.id, error: { code: -32601, message: 'no such method' } });
      if (m.params?.sessionId !== sessionId)
        return send({ id: m.id, error: { code: -32002, message: 'no such session' } });
      // The protocol's load: the history replays as updates first, then the answer.
      update({ sessionUpdate: 'user_message_chunk', content: { type: 'text', text: 'an earlier question' } });
      update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'AN OLD ANSWER' } });
      loaded = true;
      return send({ id: m.id, result: {} });
    case 'authenticate':
      process.stderr.write(`authenticated with ${m.params?.methodId}\n`);
      return send({ id: m.id, result: {} });
    case 'session/prompt':
      void prompt(m.id, m.params);
      return;
    case 'session/cancel':
      onCancel();
      if (scenario === 'hang' && promptId !== null)
        send({ id: promptId, result: { stopReason: 'cancelled' } });
      return;
    default:
      if (m.id !== undefined) send({ id: m.id, error: { code: -32601, message: 'no such method' } });
  }
});
rl.on('close', () => process.exit(0));
