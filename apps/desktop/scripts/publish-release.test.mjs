/**
 * Publishing to nvx.sh against a fake server: the three calls in order,
 * the file going straight to storage, a retry of the same build passing,
 * and a different build under a published version failing clearly.
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash, generateKeyPairSync, randomBytes, sign } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  channelOf,
  githubAssetUrl,
  minisignPublicKey,
  pickBundle,
  platform,
  publish,
  publishExternal,
  updaterPubkey,
  verifyBundle,
  verifyUpdaterSignature,
} from './publish-release.mjs';

let server;
let base;
const calls = [];
/** version → the size it was published with */
const published = new Map();
const stored = new Map();
const externals = [];

before(async () => {
  server = createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const raw = Buffer.concat(chunks);
    calls.push({
      method: req.method,
      url: req.url,
      auth: req.headers.authorization ?? null,
      type: req.headers['content-type'] ?? null,
    });
    const json = (status, body) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(body));
    };
    if (req.url === '/api/releases/upload') {
      const meta = JSON.parse(raw.toString());
      if (published.has(meta.version)) return json(409, { error: { code: 'release.exists' } });
      const store = meta.notes === 'supabase' ? 'supabase' : 'r2';
      return json(200, {
        upload_url: `${base}/storage/${meta.filename}`,
        method: 'PUT',
        store,
        path: meta.filename,
      });
    }
    if (req.url?.startsWith('/storage/')) {
      stored.set(decodeURIComponent(req.url), raw.length);
      res.writeHead(200);
      return res.end();
    }
    if (req.url?.startsWith('/repos/Envxsion/nvx_ancile/releases/tags/')) {
      const tag = decodeURIComponent(req.url.split('/').pop());
      if (tag === 'v9.9.9') return json(404, {});
      return json(200, {
        draft: tag === 'v0.0.1-draft',
        assets: [
          {
            name: 'NVX.Ancile_1.1.0_x64-setup.exe',
            browser_download_url: `https://github.example/${tag}/NVX.Ancile_1.1.0_x64-setup.exe`,
          },
        ],
      });
    }
    if (req.url === '/api/releases/publish') {
      const meta = JSON.parse(raw.toString());
      if (meta.external_url) {
        externals.push(meta.external_url);
        const prior = published.get(meta.version);
        if (prior !== undefined)
          return prior === meta.size_bytes ? json(200, {}) : json(409, { error: { code: 'release.exists' } });
        published.set(meta.version, meta.size_bytes);
        return json(201, {});
      }
      const prior = published.get(meta.version);
      if (prior !== undefined)
        return prior === meta.size_bytes ? json(200, {}) : json(409, { error: { code: 'release.exists' } });
      if (stored.get(`/storage/${meta.filename}`) !== meta.size_bytes)
        return json(409, { error: { code: 'release.no_file' } });
      published.set(meta.version, meta.size_bytes);
      return json(201, {});
    }
    json(404, {});
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(() => server.close());

function build(bytes) {
  const dir = mkdtempSync(join(tmpdir(), 'nvx-publish-'));
  const file = join(dir, 'NVX Ancile_1.0.0_x64-setup.exe');
  writeFileSync(file, Buffer.alloc(bytes, 1));
  return file;
}

const metaFor = (file, size, version = '1.0.0') => ({
  product: 'ancile',
  version,
  edition: 'pro',
  channel: channelOf(version),
  target: 'windows',
  arch: 'x86_64',
  signature: 'sig',
  notes: 'test',
  size_bytes: size,
  filename: file.split(/[\\/]/).pop(),
});

describe('publish to nvx.sh', () => {
  it('uploads, sends the file to storage, then publishes', async () => {
    const file = build(1024);
    const r = await publish({ file, meta: metaFor(file, 1024), token: 'rel_test', base });
    assert.equal(r, 'published');
    assert.deepEqual(
      calls.map((c) => `${c.method} ${c.url.startsWith('/storage/') ? '/storage' : c.url}`),
      ['POST /api/releases/upload', 'PUT /storage', 'POST /api/releases/publish'],
    );
    assert.equal(calls[0].auth, 'Bearer rel_test');
    assert.equal(calls[1].auth, null, 'the storage link carries no release token');
    assert.equal(calls[1].type, null, 'no content-type: a presigned PUT signs only the host');
  });

  it('sends a Pro installer only to R2, never to the 50 MB fallback', async () => {
    const file = build(1024);
    const before = calls.length;
    const meta = { ...metaFor(file, 1024), version: '3.0.0', edition: 'pro', notes: 'supabase' };
    assert.equal(await publish({ file, meta, token: 'rel_test', base, requireStore: 'r2' }), 'skipped');
    assert.deepEqual(
      calls.slice(before).map((c) => `${c.method} ${c.url}`),
      ['POST /api/releases/upload'],
      'nothing is sent to storage or published',
    );
  });

  it('treats the same build again as already done', async () => {
    const file = build(1024);
    assert.equal(await publish({ file, meta: metaFor(file, 1024), token: 'rel_test', base }), 'already');
  });

  it('fails clearly for a different build under a published version', async () => {
    const file = build(2048);
    await assert.rejects(
      publish({ file, meta: metaFor(file, 2048), token: 'rel_test', base }),
      /raise the version/,
    );
  });
});

describe('release details', () => {
  it('names the platform as Tauri does', () => {
    assert.deepEqual(platform('win32', 'x64'), { target: 'windows', arch: 'x86_64' });
    assert.deepEqual(platform('darwin', 'arm64'), { target: 'darwin', arch: 'aarch64' });
    assert.deepEqual(platform('linux', 'x64'), { target: 'linux', arch: 'x86_64' });
  });

  it('calls a pre-release beta', () => {
    assert.equal(channelOf('1.2.0-beta.1'), 'beta');
    assert.equal(channelOf('1.2.0'), 'stable');
  });

  it('picks the one updater bundle per platform', () => {
    const files = [
      'a/msi/X.msi',
      'a/nsis/X_x64-setup.exe',
      'a/dmg/X.dmg',
      'a/macos/X.app.tar.gz',
      'a/appimage/X.AppImage',
      'a/deb/X.deb',
    ];
    assert.equal(pickBundle(files, 'windows'), 'a/nsis/X_x64-setup.exe');
    assert.equal(pickBundle(files, 'darwin'), 'a/macos/X.app.tar.gz');
    assert.equal(pickBundle(files, 'linux'), 'a/appimage/X.AppImage');
    assert.equal(pickBundle(['a/X.msi'], 'windows'), 'a/X.msi');
    assert.equal(pickBundle([], 'linux'), null);
  });
});

describe('free builds published from their GitHub release', () => {
  const name = 'NVX Ancile_1.1.0_x64-setup.exe';

  it('finds the public asset, matching a name GitHub stored with dots', async () => {
    const url = await githubAssetUrl({
      repo: 'Envxsion/nvx_ancile',
      tag: 'v1.1.0',
      filename: name,
      api: base,
    });
    assert.equal(url, 'https://github.example/v1.1.0/NVX.Ancile_1.1.0_x64-setup.exe');
  });

  it('refuses a draft release, whose files are not public', async () => {
    await assert.rejects(
      githubAssetUrl({ repo: 'Envxsion/nvx_ancile', tag: 'v0.0.1-draft', filename: name, api: base }),
      /draft/,
    );
    await assert.rejects(
      githubAssetUrl({ repo: 'Envxsion/nvx_ancile', tag: 'v9.9.9', filename: name, api: base }),
      /no release/,
    );
  });

  it('publishes with external_url and no upload, and a retry of the same build passes', async () => {
    const meta = { ...metaFor(`x/${name}`, 4096, '1.1.0'), edition: 'free', filename: name };
    const before = calls.length;
    await publishExternal({ meta, externalUrl: 'https://github.example/a.exe', token: 'rel_test', base });
    assert.deepEqual(
      calls.slice(before).map((c) => c.url),
      ['/api/releases/publish'],
    );
    assert.equal(externals.at(-1), 'https://github.example/a.exe');
    await publishExternal({ meta, externalUrl: 'https://github.example/a.exe', token: 'rel_test', base });
    await assert.rejects(
      publishExternal({
        meta: { ...meta, size_bytes: 1 },
        externalUrl: 'https://github.example/b.exe',
        token: 'rel_test',
        base,
      }),
      /raise the version/,
    );
  });
});

/**
 * A7 (FB review S2): the updater's public key has one committed place, tauri.conf.json
 * plugins.updater.pubkey. A build whose config has none is never published: the installed app could
 * not verify it. The repository's own config is read too, so this says whether the key is in yet.
 */
describe('the updater public key', () => {
  const conf = (pubkey) =>
    JSON.stringify({ plugins: { updater: { pubkey, endpoints: ['https://x/{{target}}'] } } });

  it('is read from plugins.updater.pubkey, trimmed', () => {
    assert.equal(updaterPubkey(conf('dW50cnVzdGVkIGNvbW1lbnQ6IHRlc3Q=')), 'dW50cnVzdGVkIGNvbW1lbnQ6IHRlc3Q=');
    assert.equal(updaterPubkey(conf('  abc=  ')), 'abc=');
  });

  it('is null when the key is missing, empty, or the config is not JSON', () => {
    assert.equal(updaterPubkey(conf('')), null);
    assert.equal(updaterPubkey(conf('   ')), null);
    assert.equal(updaterPubkey(JSON.stringify({ plugins: {} })), null);
    assert.equal(updaterPubkey(JSON.stringify({ plugins: { updater: { endpoints: [] } } })), null);
    assert.equal(updaterPubkey('{not json'), null);
    assert.equal(updaterPubkey(''), null);
  });

  it("the committed tauri.conf.json has the key's place, and says whether it is in yet", () => {
    const text = readFileSync(new URL('../src-tauri/tauri.conf.json', import.meta.url), 'utf8');
    const parsed = JSON.parse(text);
    assert.equal(
      typeof parsed.plugins?.updater?.pubkey,
      'string',
      'plugins.updater.pubkey is the committed place',
    );
    assert.equal(parsed.app?.withGlobalTauri, false, 'A8: no Tauri global on any page');
    if (!updaterPubkey(text))
      console.warn(
        'tauri.conf.json: the updater public key is not in yet; a release build fails until it is.',
      );
  });
});

/**
 * GH1e: the repository's secrets cannot be read back, so nobody can prove the stored
 * signing key is the one the committed public key was made from. Before anything is published, every .sig
 * is checked against that committed key (minisign, Ed25519, as Tauri v2 writes it: the BLAKE2b-512
 * prehashed form, and the legacy form the updater also accepts), and a mismatch stops the release with a
 * plain message. The key pairs here are made inside the test and thrown away; the real private key is
 * never read or used.
 */
const hexId = (id) => Buffer.from(id).reverse().toString('hex').toUpperCase();

function makeKeys() {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const raw = publicKey.export({ format: 'der', type: 'spki' }).subarray(-32);
  const keyId = randomBytes(8);
  const line = Buffer.concat([Buffer.from('Ed'), keyId, raw]).toString('base64');
  const pubText = `untrusted comment: minisign public key: ${hexId(keyId)}\n${line}\n`;
  return { privateKey, keyId, pubText, pubkey: Buffer.from(pubText).toString('base64') };
}

/** The .sig a signer writes for `data`: base64 of the minisign signature file (what Tauri stores). */
function signed(
  keys,
  data,
  { alg = 'ED', comment = 'timestamp:1700000000\tfile:update.exe', raw = false } = {},
) {
  const message = alg === 'ED' ? createHash('blake2b512').update(data).digest() : data;
  const sig = sign(null, message, keys.privateKey);
  const line = Buffer.concat([Buffer.from(alg), keys.keyId, sig]).toString('base64');
  const global = sign(null, Buffer.concat([sig, Buffer.from(comment)]), keys.privateKey);
  const text = `untrusted comment: signature from tauri secret key\n${line}\ntrusted comment: ${comment}\n${global.toString('base64')}\n`;
  return raw ? text : Buffer.from(text).toString('base64');
}

const scratch = [];
function folder() {
  const dir = mkdtempSync(join(tmpdir(), 'nvx-sigcheck-'));
  scratch.push(dir);
  return dir;
}
after(() => {
  for (const d of scratch) rmSync(d, { recursive: true, force: true });
});

function bundleFile(dir, name, bytes = 4096) {
  const file = join(dir, name);
  writeFileSync(file, randomBytes(bytes));
  return file;
}

describe('the update signature against the committed public key', () => {
  it('accepts what Tauri writes: a prehashed (BLAKE2b-512) signature by the committed key', () => {
    const keys = makeKeys();
    const file = bundleFile(folder(), 'NVX Ancile_1.0.0_x64-setup.exe');
    const r = verifyUpdaterSignature({ file, sig: signed(keys, readFileSync(file)), pubkey: keys.pubkey });
    assert.equal(r.ok, true);
    assert.equal(r.keyId, hexId(keys.keyId));
  });

  it('accepts the legacy form too (the updater does), and the unwrapped text of the key and the signature', () => {
    const keys = makeKeys();
    const file = bundleFile(folder(), 'X.AppImage');
    const data = readFileSync(file);
    const legacy = signed(keys, data, { alg: 'Ed' });
    assert.equal(verifyUpdaterSignature({ file, sig: legacy, pubkey: keys.pubkey }).ok, true);
    const plain = signed(keys, data, { raw: true });
    assert.equal(verifyUpdaterSignature({ file, sig: plain, pubkey: keys.pubText }).ok, true);
  });

  it('refuses a signature made with another key, and says the keys differ', () => {
    const committed = makeKeys();
    const stored = makeKeys();
    const file = bundleFile(folder(), 'X-setup.exe');
    const r = verifyUpdaterSignature({
      file,
      sig: signed(stored, readFileSync(file)),
      pubkey: committed.pubkey,
    });
    assert.equal(r.ok, false);
    assert.match(r.message, /signed with a different key/);
    assert.match(r.message, /TAURI_SIGNING_PRIVATE_KEY/);
    assert.match(r.message, /refuse this update/);
    assert.ok(r.message.includes(hexId(stored.keyId)));
    assert.ok(r.message.includes(hexId(committed.keyId)));
    assert.ok(!r.message.includes('\u2014'), 'no em dash in a message a person reads');
  });

  it('refuses a forger who copies the key id: the signature itself fails', () => {
    const committed = makeKeys();
    const forger = { ...makeKeys(), keyId: committed.keyId };
    const file = bundleFile(folder(), 'X-setup.exe');
    const r = verifyUpdaterSignature({
      file,
      sig: signed(forger, readFileSync(file)),
      pubkey: committed.pubkey,
    });
    assert.equal(r.ok, false);
    assert.match(r.message, /does not match the file/);
  });

  it('refuses a file that changed after it was signed, by one byte', () => {
    const keys = makeKeys();
    const file = bundleFile(folder(), 'X-setup.exe');
    const data = readFileSync(file);
    const sig = signed(keys, data);
    const changed = Buffer.from(data);
    changed[100] ^= 1;
    writeFileSync(file, changed);
    const r = verifyUpdaterSignature({ file, sig, pubkey: keys.pubkey });
    assert.equal(r.ok, false);
    assert.match(r.message, /does not match the file/);
  });

  it("refuses a trusted comment that was altered (the signature's second half)", () => {
    const keys = makeKeys();
    const file = bundleFile(folder(), 'X-setup.exe');
    const text = Buffer.from(signed(keys, readFileSync(file)), 'base64').toString('utf8');
    const altered = Buffer.from(text.replace('timestamp:1700000000', 'timestamp:1800000000')).toString(
      'base64',
    );
    const r = verifyUpdaterSignature({ file, sig: altered, pubkey: keys.pubkey });
    assert.equal(r.ok, false);
    assert.match(r.message, /comment/);
  });

  it('refuses anything that is not a minisign signature, with a plain message', () => {
    const keys = makeKeys();
    const file = bundleFile(folder(), 'X-setup.exe');
    const truncated = Buffer.from('untrusted comment: x\nAAAA\n').toString('base64');
    for (const sig of ['', '   ', 'not a signature', truncated, 'dGVzdA==']) {
      const r = verifyUpdaterSignature({ file, sig, pubkey: keys.pubkey });
      assert.equal(r.ok, false, JSON.stringify(sig));
      assert.match(r.message, /not a minisign signature/);
    }
    // An unknown algorithm marker is refused rather than guessed at.
    const lines = Buffer.from(signed(keys, readFileSync(file)), 'base64')
      .toString('utf8')
      .split('\n');
    const bytes = Buffer.from(lines[1], 'base64');
    bytes.write('XX', 0);
    lines[1] = bytes.toString('base64');
    const odd = Buffer.from(lines.join('\n')).toString('base64');
    assert.equal(verifyUpdaterSignature({ file, sig: odd, pubkey: keys.pubkey }).ok, false);
  });

  it('refuses when the committed key is not a minisign key, so nothing is checked against nothing', () => {
    const keys = makeKeys();
    const file = bundleFile(folder(), 'X-setup.exe');
    const truncated = Buffer.from('untrusted comment: x\nAAAA\n').toString('base64');
    for (const pubkey of ['', 'nope', truncated]) {
      const r = verifyUpdaterSignature({ file, sig: signed(keys, readFileSync(file)), pubkey });
      assert.equal(r.ok, false, JSON.stringify(pubkey));
      assert.match(r.message, /tauri\.conf\.json is not a minisign key/);
    }
  });

  // Public test vectors made by real minisign (the data is the four bytes "test"), as published in the
  // minisign-verify crate's own tests, which is what the Tauri updater verifies with. They show the check
  // here agrees with the real format, not just with signatures this file makes for itself.
  const REAL_KEY = 'RWQf6LRCGA9i53mlYecO4IzT51TGPpvWucNSCh1CBM0QTaLn73Y7GFO3';
  const REAL_LEGACY = [
    'untrusted comment: signature from minisign secret key',
    'RWQf6LRCGA9i59SLOFxz6NxvASXDJeRtuZykwQepbDEGt87ig1BNpWaVWuNrm73YiIiJbq71Wi+dP9eKL8OC351vwIasSSbXxwA=',
    'trusted comment: timestamp:1555779966\tfile:test',
    'QtKMXWyYcwdpZAlPF7tE2ENJkRd1ujvKjlj1m9RtHTBnZPa5WKU5uWRs5GoP5M/VqE81QFuMKI5k/SfNQUaOAA==',
  ].join('\n');
  const REAL_PREHASHED = [
    'untrusted comment: signature from minisign secret key',
    'RUQf6LRCGA9i559r3g7V1qNyJDApGip8MfqcadIgT9CuhV3EMhHoN1mGTkUidF/z7SrlQgXdy8ofjb7bNJJylDOocrCo8KLzZwo=',
    'trusted comment: timestamp:1556193335\tfile:test',
    'y/rUw2y8/hOUYjZU71eHp/Wo1KZ40fGy2VJEDl34XMJM+TX48Ss/17u3IvIfbVR1FkZZSNCisQbuQY+bHwhEBg==',
  ].join('\n');

  it('agrees with real minisign signatures, prehashed and legacy, and refuses other data', () => {
    const dir = folder();
    const file = join(dir, 'test');
    writeFileSync(file, 'test');
    for (const sig of [REAL_PREHASHED, REAL_LEGACY, Buffer.from(REAL_PREHASHED).toString('base64')]) {
      const r = verifyUpdaterSignature({ file, sig, pubkey: REAL_KEY });
      assert.equal(r.ok, true, r.message);
      assert.equal(r.keyId, 'E7620F1842B4E81F');
    }
    writeFileSync(file, 'Test');
    assert.equal(verifyUpdaterSignature({ file, sig: REAL_PREHASHED, pubkey: REAL_KEY }).ok, false);
    assert.equal(verifyUpdaterSignature({ file, sig: REAL_LEGACY, pubkey: REAL_KEY }).ok, false);
  });

  it("understands the committed key's form (public: it is in tauri.conf.json)", () => {
    const conf = JSON.parse(readFileSync(new URL('../src-tauri/tauri.conf.json', import.meta.url), 'utf8'));
    const key = minisignPublicKey(conf.plugins.updater.pubkey);
    assert.ok(key, 'the committed key is a minisign public key');
    assert.equal(key.keyId.length, 8);
    assert.equal(key.key.length, 32);
  });
});

describe('every produced .sig in a bundle folder is checked', () => {
  const setup = (dir, keys, { files = ['A-setup.exe', 'B.msi'], signWith = () => keys } = {}) => {
    mkdirSync(join(dir, 'nsis'), { recursive: true });
    for (const [i, name] of files.entries()) {
      const file = bundleFile(join(dir, 'nsis'), name, 2048 + i);
      writeFileSync(`${file}.sig`, signed(signWith(name), readFileSync(file)));
    }
  };

  it('passes when each .sig is by the committed key, and names each file it checked', () => {
    const keys = makeKeys();
    const dir = folder();
    setup(dir, keys);
    const r = verifyBundle(dir, keys.pubkey);
    assert.equal(r.ok, true);
    assert.deepEqual(r.checked.map((c) => c.name).sort(), ['A-setup.exe', 'B.msi']);
  });

  it('fails if any one is by another key, and names that file', () => {
    const keys = makeKeys();
    const other = makeKeys();
    const dir = folder();
    setup(dir, keys, { signWith: (name) => (name === 'B.msi' ? other : keys) });
    const r = verifyBundle(dir, keys.pubkey);
    assert.equal(r.ok, false);
    assert.deepEqual(
      r.checked.filter((c) => !c.ok).map((c) => c.name),
      ['B.msi'],
    );
    assert.match(r.checked.find((c) => !c.ok).message, /B\.msi was signed with a different key/);
  });

  it('fails when a .sig has no file beside it, and when there is no .sig at all', () => {
    const keys = makeKeys();
    const dir = folder();
    setup(dir, keys, { files: ['A-setup.exe'] });
    rmSync(join(dir, 'nsis', 'A-setup.exe'));
    const orphan = verifyBundle(dir, keys.pubkey);
    assert.equal(orphan.ok, false);
    assert.match(orphan.checked[0].message, /has no file beside it/);
    const empty = folder();
    mkdirSync(join(empty, 'nsis'), { recursive: true });
    bundleFile(join(empty, 'nsis'), 'A-setup.exe');
    const none = verifyBundle(empty, keys.pubkey);
    assert.equal(none.ok, false);
    assert.match(none.message, /No update signatures/);
  });
});

/**
 * Through the real entry point: the script as a process, against the fake nvx.sh above. A mismatched
 * signature sends nothing at all (no upload, no publish); a matching one goes through as before.
 */
describe('the release script refuses to publish a mismatched signature', () => {
  const script = fileURLToPath(new URL('./publish-release.mjs', import.meta.url));
  const { target } = platform();
  const names = {
    windows: 'NVX Ancile_5.0.0_x64-setup.exe',
    darwin: 'NVX Ancile.app.tar.gz',
    linux: 'NVX Ancile.AppImage',
  };
  const name = names[target];

  function arrange(keys, signWith) {
    const root = folder();
    const dir = join(root, 'bundle');
    mkdirSync(join(dir, 'x'), { recursive: true });
    const file = bundleFile(join(dir, 'x'), name, 3000);
    writeFileSync(`${file}.sig`, signed(signWith, readFileSync(file)));
    const conf = join(root, 'tauri.conf.json');
    writeFileSync(conf, JSON.stringify({ plugins: { updater: { pubkey: keys.pubkey } } }));
    return { dir, conf };
  }

  // Asynchronous: the fake nvx.sh lives in this process, so a blocking spawn would never let it answer.
  const run = (args, env = {}) =>
    new Promise((resolve) => {
      const child = spawn(process.execPath, [script, ...args], {
        env: { PATH: process.env.PATH, NVX_RELEASE_BASE: base, ...env },
      });
      let stdout = '';
      let stderr = '';
      child.stdout.on('data', (d) => {
        stdout += d;
      });
      child.stderr.on('data', (d) => {
        stderr += d;
      });
      child.on('close', (status) => resolve({ status, stdout, stderr }));
    });
  const publishArgs = (a) => [
    '--edition',
    'pro',
    '--version',
    '5.0.0',
    '--upload',
    '--bundle-dir',
    a.dir,
    '--conf',
    a.conf,
  ];

  it('sends nothing, says why, and exits non-zero when the signing key is not the committed one', async () => {
    const committed = makeKeys();
    const arranged = arrange(committed, makeKeys());
    const before = calls.length;
    const r = await run(publishArgs(arranged), { NVX_RELEASE_TOKEN: 'rel_test' });
    assert.equal(r.status, 1, r.stderr);
    assert.match(r.stderr, /signed with a different key/);
    assert.match(r.stderr, /Nothing was published/);
    assert.equal(calls.length, before, 'no request reached nvx.sh or its storage');
  });

  it('publishes as before when the signature is by the committed key', async () => {
    const keys = makeKeys();
    const arranged = arrange(keys, keys);
    const before = calls.length;
    const r = await run(publishArgs(arranged), { NVX_RELEASE_TOKEN: 'rel_test' });
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /Published/);
    assert.ok(calls.length > before);
  });

  it('--verify checks every .sig with no token and no network, for the workflow to run before anything goes public', async () => {
    const keys = makeKeys();
    const good = arrange(keys, keys);
    const before = calls.length;
    const ok = await run(['--verify', '--bundle-dir', good.dir, '--conf', good.conf]);
    assert.equal(ok.status, 0, ok.stderr);
    assert.match(ok.stdout, /Signature checked/);
    const bad = arrange(keys, makeKeys());
    const refused = await run(['--verify', '--bundle-dir', bad.dir, '--conf', bad.conf]);
    assert.equal(refused.status, 1);
    assert.match(refused.stderr, /signed with a different key/);
    assert.equal(calls.length, before, 'verifying sends nothing');
  });

  it('--verify also refuses a build with no committed key', async () => {
    const keys = makeKeys();
    const { dir } = arrange(keys, keys);
    const conf = join(folder(), 'tauri.conf.json');
    writeFileSync(conf, JSON.stringify({ plugins: { updater: { pubkey: '' } } }));
    const r = await run(['--verify', '--bundle-dir', dir, '--conf', conf]);
    assert.equal(r.status, 1);
    assert.match(r.stderr, /no updater public key/);
  });
});
