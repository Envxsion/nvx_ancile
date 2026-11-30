/**
 * CD1a test double: a tiny language server that speaks LSP over stdio, so the client, the manager and the
 * tools are proved against a real child process with no language server installed. It understands "declarations"
 * (function, class, const, let, var, def, fn, func, interface, type NAME) in the .ts, .js and .py files under its
 * root, and answers definition, references, symbols, hover and rename from them. A line that holds
 * `// ERROR: text` is reported as an error on that line.
 *
 * Behaviour switches (environment variables, set by the test):
 *   FAKE_LSP_LOG         a file; every method received is appended, one per line
 *   FAKE_LSP_INIT_DELAY  milliseconds to wait before answering initialize
 *   FAKE_LSP_HANG        a method never answered
 *   FAKE_LSP_CRASH       a method that makes the process exit(1) when it arrives
 *   FAKE_LSP_CRASH_ONCE  a file: crash on FAKE_LSP_CRASH only while the file does not exist (it is then made)
 *   FAKE_LSP_NO_PUSH     do not publish diagnostics
 */
import { appendFileSync, existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

// A program found on the PATH is asked its version before it is offered; the real servers answer and exit.
if (process.argv.includes('--version')) {
  process.stdout.write('fake-lsp 1.0\n');
  process.exit(0);
}

const env = process.env;
const docs = new Map();
let root = process.cwd();
let buf = Buffer.alloc(0);

const log = (m) => env.FAKE_LSP_LOG && appendFileSync(env.FAKE_LSP_LOG, `${m}\n`);

function send(msg) {
  const body = JSON.stringify({ jsonrpc: '2.0', ...msg });
  process.stdout.write(`Content-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`);
}
const reply = (id, result) => send({ id, result });

const DECL = /\b(function|class|const|let|var|def|fn|func|interface|type)\s+([A-Za-z_][A-Za-z0-9_]*)/;
const KIND = {
  function: 12,
  def: 12,
  fn: 12,
  func: 12,
  class: 5,
  interface: 11,
  type: 5,
  const: 13,
  let: 13,
  var: 13,
};

function files() {
  const out = [];
  const walk = (dir) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      if (e.name === 'node_modules' || e.name === '.git') continue;
      const p = join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (/\.(ts|js|py)$/.test(e.name)) out.push(p);
    }
  };
  walk(root);
  return out;
}
const textOf = (path) => {
  const uri = pathToFileURL(path).href;
  return docs.has(uri) ? docs.get(uri).text : readFileSync(path, 'utf8');
};
const wordAt = (text, line, ch) => {
  const l = text.split(/\r?\n/)[line] ?? '';
  let a = ch;
  let b = ch;
  while (a > 0 && /\w/.test(l[a - 1])) a--;
  while (b < l.length && /\w/.test(l[b])) b++;
  return l.slice(a, b);
};
const occurrences = (word) => {
  const out = [];
  const re = new RegExp(`\\b${word}\\b`, 'g');
  for (const f of files()) {
    textOf(f)
      .split(/\r?\n/)
      .forEach((l, i) => {
        for (const m of l.matchAll(re))
          out.push({
            uri: pathToFileURL(f).href,
            range: {
              start: { line: i, character: m.index },
              end: { line: i, character: m.index + word.length },
            },
          });
      });
  }
  return out;
};
const declarations = (text) => {
  const lines = text.split(/\r?\n/);
  const found = [];
  lines.forEach((l, i) => {
    const m = DECL.exec(l);
    if (m)
      found.push({ name: m[2], kind: KIND[m[1]], line: i, character: m.index + m[0].length - m[2].length });
  });
  return found.map((d, n) => ({ ...d, end: (found[n + 1]?.line ?? lines.length) - 1 }));
};

function diagnose(uri, text) {
  if (env.FAKE_LSP_NO_PUSH) return;
  const diagnostics = [];
  text.split(/\r?\n/).forEach((l, i) => {
    const m = /\/\/ ERROR: (.*)$/.exec(l);
    if (m)
      diagnostics.push({
        range: { start: { line: i, character: 0 }, end: { line: i, character: l.length } },
        severity: 1,
        message: m[1],
        source: 'fake',
        code: 'E1',
      });
  });
  send({ method: 'textDocument/publishDiagnostics', params: { uri, diagnostics } });
}

async function handle(msg) {
  const { id, method, params } = msg;
  // An answer to a request this server made (workspace/applyEdit): written to the log for the test to read.
  if (method === undefined) return log(`response:${JSON.stringify(msg.result)}`);
  log(method);
  if (method === env.FAKE_LSP_CRASH) {
    const once = env.FAKE_LSP_CRASH_ONCE;
    if (!once || !existsSync(once)) {
      if (once) writeFileSync(once, 'x');
      process.exit(1);
    }
  }
  if (method === env.FAKE_LSP_HANG) return;
  switch (method) {
    case 'initialize': {
      root = params.rootUri ? fileURLToPath(params.rootUri) : root;
      if (env.FAKE_LSP_INIT_DELAY) await new Promise((r) => setTimeout(r, Number(env.FAKE_LSP_INIT_DELAY)));
      return reply(id, {
        capabilities: {
          textDocumentSync: 1,
          definitionProvider: true,
          referencesProvider: true,
          documentSymbolProvider: true,
          workspaceSymbolProvider: true,
          hoverProvider: true,
          renameProvider: true,
        },
      });
    }
    case 'initialized':
      if (env.FAKE_LSP_APPLY_EDIT)
        send({ id: 9001, method: 'workspace/applyEdit', params: { edit: { changes: {} } } });
      return;
    case 'textDocument/didOpen': {
      const d = params.textDocument;
      docs.set(d.uri, { text: d.text, version: d.version });
      return diagnose(d.uri, d.text);
    }
    case 'textDocument/didChange': {
      const text = params.contentChanges.at(-1).text;
      docs.set(params.textDocument.uri, { text, version: params.textDocument.version });
      return diagnose(params.textDocument.uri, text);
    }
    case 'textDocument/didClose':
      return docs.delete(params.textDocument.uri);
    case 'textDocument/definition': {
      const path = fileURLToPath(params.textDocument.uri);
      const word = wordAt(textOf(path), params.position.line, params.position.character);
      const out = [];
      for (const f of files())
        for (const d of declarations(textOf(f)))
          if (d.name === word)
            out.push({
              uri: pathToFileURL(f).href,
              range: {
                start: { line: d.line, character: d.character },
                end: { line: d.line, character: d.character + word.length },
              },
            });
      return reply(id, out);
    }
    case 'textDocument/references': {
      const path = fileURLToPath(params.textDocument.uri);
      return reply(id, occurrences(wordAt(textOf(path), params.position.line, params.position.character)));
    }
    case 'textDocument/documentSymbol': {
      const path = fileURLToPath(params.textDocument.uri);
      return reply(
        id,
        declarations(textOf(path)).map((d) => ({
          name: d.name,
          kind: d.kind,
          range: { start: { line: d.line, character: 0 }, end: { line: d.end, character: 1000 } },
          selectionRange: {
            start: { line: d.line, character: d.character },
            end: { line: d.line, character: d.character + d.name.length },
          },
        })),
      );
    }
    case 'workspace/symbol': {
      const q = String(params.query ?? '').toLowerCase();
      const out = [];
      for (const f of files())
        for (const d of declarations(textOf(f)))
          if (d.name.toLowerCase().includes(q))
            out.push({
              name: d.name,
              kind: d.kind,
              location: {
                uri: pathToFileURL(f).href,
                range: {
                  start: { line: d.line, character: d.character },
                  end: { line: d.line, character: d.character + d.name.length },
                },
              },
            });
      return reply(id, out);
    }
    case 'textDocument/hover': {
      const path = fileURLToPath(params.textDocument.uri);
      const text = textOf(path);
      const word = wordAt(text, params.position.line, params.position.character);
      for (const f of files())
        for (const d of declarations(textOf(f)))
          if (d.name === word)
            return reply(id, {
              contents: {
                kind: 'markdown',
                value: `\`\`\`ts\n${textOf(f).split(/\r?\n/)[d.line].trim()}\n\`\`\``,
              },
            });
      return reply(id, null);
    }
    case 'textDocument/rename': {
      const path = fileURLToPath(params.textDocument.uri);
      const word = wordAt(textOf(path), params.position.line, params.position.character);
      const changes = {};
      for (const o of occurrences(word)) {
        changes[o.uri] ??= [];
        changes[o.uri].push({ range: o.range, newText: params.newName });
      }
      return reply(id, { changes });
    }
    case 'shutdown':
      return reply(id, null);
    case 'exit':
      process.exit(0);
      return;
    default:
      if (id !== undefined) reply(id, null);
  }
}

process.stdin.on('data', (chunk) => {
  buf = Buffer.concat([buf, chunk]);
  for (;;) {
    const head = buf.indexOf('\r\n\r\n');
    if (head < 0) return;
    const m = /Content-Length: (\d+)/i.exec(buf.subarray(0, head).toString());
    const len = Number(m?.[1] ?? 0);
    if (buf.length < head + 4 + len) return;
    const body = buf.subarray(head + 4, head + 4 + len).toString('utf8');
    buf = buf.subarray(head + 4 + len);
    void handle(JSON.parse(body));
  }
});
process.stdin.on('end', () => process.exit(0));
