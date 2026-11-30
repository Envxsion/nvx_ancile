#!/usr/bin/env node
// CD1b test double: a stand-in for the ast-grep command line that speaks its JSON output and nothing else. It has no
// parser: a pattern is turned into a regular expression (`$NAME` is one run of code with no brackets or commas in
// it, `$$$NAME` is any run), which is enough for the patterns the tests use. It never writes a file (ast-grep only
// does with --update-all or interactively; both are refused here, so a test fails if the code ever passes them).
//
// Environment: FAKE_ASTGREP_LOG (append one JSON line per run: the arguments and the folder it ran in),
// FAKE_ASTGREP_MODE: `fail` (exit 1 as for a pattern that does not parse), `hang` (never answers),
// `outside` (also reports a match in the file named by FAKE_ASTGREP_OUTSIDE), `garbage` (a line that is not JSON),
// `shift` (byte offsets that do not line up with the file, as if it changed while ast-grep read it).
import { appendFileSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { extname, join } from 'node:path';

const argv = process.argv.slice(2);
if (process.env.FAKE_ASTGREP_LOG)
  appendFileSync(process.env.FAKE_ASTGREP_LOG, `${JSON.stringify({ argv, cwd: process.cwd() })}\n`);
if (argv.includes('--version')) {
  console.log('ast-grep 0.51.3');
  process.exit(0);
}
if (argv[0] !== 'run') {
  console.error('error: unrecognized subcommand');
  process.exit(2);
}
for (const bad of ['-U', '--update-all', '-i', '--interactive']) {
  if (argv.includes(bad)) {
    console.error(`the fake ast-grep never writes (${bad})`);
    process.exit(2);
  }
}

const opt = (name) => {
  const hit = argv.find((a) => a.startsWith(`--${name}=`));
  return hit === undefined ? undefined : hit.slice(name.length + 3);
};
const pattern = opt('pattern');
const rewrite = opt('rewrite');
const lang = opt('lang');
const style = opt('json');
const paths = argv.slice(1).filter((a) => !a.startsWith('--'));
const mode = process.env.FAKE_ASTGREP_MODE ?? '';

if (mode === 'hang') {
  setInterval(() => {}, 1000);
} else if (mode === 'fail' || pattern === undefined || !lang) {
  console.error('Error: Cannot parse query as a valid pattern.');
  process.exit(1);
} else {
  run();
}

function run() {
  const exts = {
    ts: ['.ts', '.mts', '.cts'],
    tsx: ['.tsx'],
    js: ['.js', '.mjs', '.cjs', '.jsx'],
    jsx: ['.jsx'],
    py: ['.py'],
    rs: ['.rs'],
    go: ['.go'],
  }[lang] ?? [`.${lang}`];

  const names = [];
  let src = '';
  let last = 0;
  const esc = (s) => s.replace(/[.*+?^{}()|[\]\\]/g, '\\$&');
  const tokens = /\$\$\$([A-Z_][A-Z0-9_]*)|\$([A-Z_][A-Z0-9_]*)|\s+|[^$\s]+|\$/g;
  for (const t of pattern.matchAll(tokens)) {
    const [whole, multi, one] = t;
    if (multi) {
      src += names.includes(multi) ? `\\k<m_${multi}>` : `(?<m_${multi}>[\\s\\S]*?)`;
      if (!names.includes(multi)) names.push(multi);
    } else if (one) {
      src += names.includes(one) ? `\\k<s_${one}>` : `(?<s_${one}>[^(),;{}]+?)`;
      if (!names.includes(one)) names.push(one);
    } else if (/^\s+$/.test(whole)) src += '\\s+';
    else src += esc(whole);
    last = t.index + whole.length;
  }
  void last;
  const re = new RegExp(src, 'g');

  const files = [];
  const walk = (p) => {
    let st;
    try {
      st = statSync(p);
    } catch {
      return;
    }
    if (st.isDirectory()) {
      for (const n of readdirSync(p).sort().reverse()) {
        if (n === 'node_modules' || n === '.git') continue;
        walk(join(p, n));
      }
    } else if (exts.includes(extname(p).toLowerCase())) files.push(p);
  };
  for (const p of paths) walk(p);
  if (mode === 'outside' && process.env.FAKE_ASTGREP_OUTSIDE) files.push(process.env.FAKE_ASTGREP_OUTSIDE);

  const out = [];
  for (const file of files) {
    const text = readFileSync(file, 'utf8');
    const starts = [0];
    for (let i = 0; i < text.length; i++) if (text[i] === '\n') starts.push(i + 1);
    const pos = (i) => {
      let line = 0;
      while (line + 1 < starts.length && starts[line + 1] <= i) line++;
      return { line, column: i - starts[line] };
    };
    for (const m of text.matchAll(re)) {
      const s = m.index;
      const e = s + m[0].length;
      const a = pos(s);
      const b = pos(e);
      const single = {};
      const multiV = {};
      for (const n of names) {
        if (m.groups[`s_${n}`] !== undefined) single[n] = { text: m.groups[`s_${n}`].trim() };
        if (m.groups[`m_${n}`] !== undefined)
          multiV[n] = m.groups[`m_${n}`]
            .split(',')
            .flatMap((x, i, all) => [{ text: x.trim() }, ...(i < all.length - 1 ? [{ text: ',' }] : [])])
            .filter((x) => x.text);
      }
      const shift = mode === 'shift' ? 3 : 0;
      const start = Buffer.byteLength(text.slice(0, s)) + shift;
      const end = Buffer.byteLength(text.slice(0, e)) + shift;
      const lineStart = starts[a.line];
      const lineEnd = starts[b.line + 1] ?? text.length;
      const match = {
        text: m[0],
        range: { byteOffset: { start, end }, start: a, end: b },
        file,
        lines: text.slice(lineStart, lineEnd).replace(/\r?\n$/, ''),
        charCount: { leading: 0, trailing: 0 },
        language: lang,
        metaVariables: { single, multi: multiV, transformed: {} },
      };
      if (rewrite !== undefined) {
        match.replacement = rewrite
          .replace(/\$\$\$([A-Z_][A-Z0-9_]*)/g, (w, n) =>
            multiV[n]
              ? multiV[n]
                  .map((x) => x.text)
                  .join(' ')
                  .replace(/ ,/g, ',')
              : w,
          )
          .replace(/\$([A-Z_][A-Z0-9_]*)/g, (w, n) => (single[n] ? single[n].text : w));
        match.replacementOffsets = { start, end };
      }
      out.push(match);
    }
  }

  if (mode === 'garbage') console.log('this is not json');
  if (style === 'stream') for (const m of out) console.log(JSON.stringify(m));
  else console.log(style === 'pretty' ? JSON.stringify(out, null, 2) : JSON.stringify(out));
}
