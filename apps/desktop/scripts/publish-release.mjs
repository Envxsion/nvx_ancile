#!/usr/bin/env node
/**
 * ------------------------------------------------------------------
 *  Title    |  Publish a release to nvx.sh
 *  Ref      |  NVX licensing and updates v2 §7 · docs/desktop.md
 *  ID       |  desktop
 * ------------------------------------------------------------------
 *  Purpose  |  Make this platform's build available to the updater at
 *           |  ancile.nvx.sh.
 *  How      |  `node scripts/publish-release.mjs --edition free|pro
 *           |  --version 1.2.3 [--notes "…"] (--github-release v1.2.3
 *           |  | --upload)`. Picks this platform's updater bundle
 *           |  (Windows NSIS setup, macOS .app.tar.gz, Linux AppImage)
 *           |  and its .sig.
 *           |  --github-release TAG (free builds): the file is already a
 *           |  public asset of that GitHub release, so nvx.sh is told where
 *           |  it is. --upload sends the file to nvx.sh instead.
 *           |  Every .sig is checked against the committed
 *           |  updater public key (minisign, Ed25519, the BLAKE2b-512
 *           |  prehashed form Tauri writes, or the legacy form) before
 *           |  anything is sent, and a mismatch stops the release with
 *           |  a plain message. `--verify` does only that, for every
 *           |  .sig under the bundle folder, with no token and no
 *           |  network (release.yml runs it before the public upload).
 *           |  `--bundle-dir` and `--conf` point it elsewhere (tests).
 *  Note     |  NVX_RELEASE_TOKEN unset: nothing is sent. NVX_RELEASE_
 *           |  BASE overrides https://nvx.sh (tests use a fake server).
 * ------------------------------------------------------------------
 */

import { createHash, createPublicKey, verify as edVerify } from 'node:crypto';
import { closeSync, existsSync, openSync, readdirSync, readFileSync, readSync, statSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
export const BUNDLE = join(here, '..', 'src-tauri', 'target', 'release', 'bundle');

/** Tauri's {{target}} and {{arch}} for a machine. */
export function platform(p = process.platform, a = process.arch) {
  const target = p === 'win32' ? 'windows' : p === 'darwin' ? 'darwin' : 'linux';
  const arch = a === 'arm64' ? 'aarch64' : a === 'ia32' ? 'i686' : a === 'arm' ? 'armv7' : 'x86_64';
  return { target, arch };
}

export const channelOf = (version) => (version.includes('-') ? 'beta' : 'stable');

export const TAURI_CONF = join(here, '..', 'src-tauri', 'tauri.conf.json');

/**
 * A7: the updater's public key, from its one committed place (tauri.conf.json plugins.updater.pubkey),
 * or null when it is missing or empty. Nothing is published that the installed app could not verify.
 */
export function updaterPubkey(confText) {
  let conf;
  try {
    conf = JSON.parse(confText);
  } catch {
    return null;
  }
  const key = conf?.plugins?.updater?.pubkey;
  return typeof key === 'string' && key.trim() ? key.trim() : null;
}

/* ---- the update signature, checked against the committed public key (GH1e) ------------------- */

/** An Ed25519 public key as a KeyObject, from its 32 raw bytes (the fixed SPKI prefix, then the key). */
const SPKI_ED25519 = Buffer.from('302a300506032b6570032100', 'hex');
const edKey = (raw) =>
  createPublicKey({ key: Buffer.concat([SPKI_ED25519, raw]), format: 'der', type: 'spki' });

/** minisign shows a key id as its eight bytes read little-endian: 5648E3D3DD00D0A8. */
const hexId = (id) => Buffer.from(id).reverse().toString('hex').toUpperCase();

/**
 * Tauri stores a minisign file (a public key, or a signature) as the file's text wrapped once in base64.
 * The text itself, and for a key the bare second line, are read too. Returns the file's non-empty lines,
 * or null when it is none of those.
 */
function minisignLines(text, { bare = false } = {}) {
  const t = String(text ?? '').trim();
  if (!t) return null;
  const lines = (s) =>
    s
      .split('\n')
      .map((l) => l.replace(/\r$/, ''))
      .filter((l) => l.trim());
  if (t.startsWith('untrusted comment:')) return lines(t);
  if (!/^[A-Za-z0-9+/=\s]+$/.test(t)) return null;
  const decoded = Buffer.from(t, 'base64').toString('utf8');
  if (decoded.startsWith('untrusted comment:')) return lines(decoded);
  return bare && Buffer.from(t, 'base64').length === 42 ? ['', t] : null;
}

/** The committed updater public key (plugins.updater.pubkey): { keyId (8 bytes), key (32 bytes) }, or null. */
export function minisignPublicKey(pubkey) {
  const lines = minisignLines(pubkey, { bare: true });
  const bytes = lines?.[1] ? Buffer.from(lines[1].trim(), 'base64') : null;
  if (bytes?.length !== 42 || bytes.subarray(0, 2).toString('latin1') !== 'Ed') return null;
  return { keyId: bytes.subarray(2, 10), key: bytes.subarray(10, 42) };
}

/** A minisign signature file: the algorithm, key id, signature, trusted comment and its signature, or null. */
function minisignSignature(text) {
  const lines = minisignLines(text);
  if (!lines || lines.length < 4) return null;
  const bytes = Buffer.from(lines[1].trim(), 'base64');
  const alg = bytes.subarray(0, 2).toString('latin1');
  if (bytes.length !== 74 || (alg !== 'ED' && alg !== 'Ed')) return null;
  if (!lines[2].startsWith('trusted comment:')) return null;
  const global = Buffer.from(lines[3].trim(), 'base64');
  if (global.length !== 64) return null;
  return {
    prehashed: alg === 'ED',
    keyId: bytes.subarray(2, 10),
    sig: bytes.subarray(10, 74),
    // The comment is signed as the bytes after "trusted comment: " (the space is part of the label).
    comment: Buffer.from(lines[2].slice('trusted comment: '.length)),
    global,
  };
}

/** BLAKE2b-512 of a file, read in pieces: an installer is over a hundred megabytes. */
function blake2bOf(file) {
  const hash = createHash('blake2b512');
  const fd = openSync(file, 'r');
  try {
    const buf = Buffer.alloc(1 << 20);
    for (let n = readSync(fd, buf, 0, buf.length, null); n > 0; n = readSync(fd, buf, 0, buf.length, null))
      hash.update(buf.subarray(0, n));
  } finally {
    closeSync(fd);
  }
  return hash.digest();
}

/**
 * Is this .sig a signature of this file by the committed public key (minisign, Ed25519, as the Tauri
 * updater checks it)? The prehashed form (BLAKE2b-512 of the file) is what Tauri writes; the legacy form
 * (the file itself) is accepted as the updater accepts it. The trusted comment's own signature is checked
 * too. Returns { ok: true, keyId } or { ok: false, message } in words a person can act on.
 */
export function verifyUpdaterSignature({ file, sig, pubkey }) {
  const name = basename(file);
  const key = minisignPublicKey(pubkey);
  if (!key)
    return {
      ok: false,
      message:
        'The updater public key in tauri.conf.json is not a minisign key, so no signature can be checked against it.',
    };
  const parsed = minisignSignature(sig);
  if (!parsed)
    return {
      ok: false,
      message: `${name} has a .sig that is not a minisign signature. Tauri writes one for each update bundle when the signing key is set.`,
    };
  const committed = hexId(key.keyId);
  if (!parsed.keyId.equals(key.keyId))
    return {
      ok: false,
      message: `${name} was signed with a different key (id ${hexId(parsed.keyId)}) from the one committed in tauri.conf.json (id ${committed}). Installed apps would refuse this update. Check that the TAURI_SIGNING_PRIVATE_KEY secret is the private half of the committed key, or commit the matching public key.`,
    };
  const publicKey = edKey(key.key);
  const message = parsed.prehashed ? blake2bOf(file) : readFileSync(file);
  if (!edVerify(null, message, publicKey, parsed.sig))
    return {
      ok: false,
      message: `The signature of ${name} does not match the file with the committed public key (id ${committed}). The file changed after it was signed, or the signing key is not the committed one. Installed apps would refuse this update.`,
    };
  if (!edVerify(null, Buffer.concat([parsed.sig, parsed.comment]), publicKey, parsed.global))
    return {
      ok: false,
      message: `The trusted comment in the signature of ${name} was changed after it was signed (committed key id ${committed}).`,
    };
  return { ok: true, keyId: committed };
}

/**
 * Every .sig under a bundle folder, each against the file beside it. { ok, checked: [{ name, ok, message?,
 * keyId? }], message? }. No .sig at all is a failure: a release build must sign its update bundles.
 */
export function verifyBundle(dir, pubkey) {
  const sigs = walk(dir).filter((f) => f.endsWith('.sig'));
  if (!sigs.length)
    return {
      ok: false,
      checked: [],
      message: `No update signatures under ${dir}. Build the installers with the updater signing key set (TAURI_SIGNING_PRIVATE_KEY).`,
    };
  const checked = sigs.map((sigFile) => {
    const file = sigFile.slice(0, -'.sig'.length);
    const name = basename(file);
    if (!existsSync(file))
      return { name, ok: false, message: `${basename(sigFile)} has no file beside it to check.` };
    return { name, ...verifyUpdaterSignature({ file, sig: readFileSync(sigFile, 'utf8'), pubkey }) };
  });
  return { ok: checked.every((c) => c.ok), checked };
}

function walk(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) return name.endsWith('.app') ? [] : walk(p);
    return [p];
  });
}

/** The one updater bundle for this target, in order of preference. */
export function pickBundle(files, target) {
  const prefer = {
    windows: [/-setup\.exe$/i, /\.msi$/i],
    darwin: [/\.app\.tar\.gz$/],
    linux: [/\.AppImage$/],
  }[target];
  for (const re of prefer ?? []) {
    const hit = files.find((f) => re.test(f));
    if (hit) return hit;
  }
  return null;
}

class Failed extends Error {}

async function call(fetchImpl, base, path, token, meta) {
  const res = await fetchImpl(`${base}${path}`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify(meta),
  });
  const body = await res.json().catch(() => ({}));
  return { status: res.status, body };
}

const codeOf = (body) => (typeof body?.error === 'object' ? body.error?.code : body?.error) ?? '';

/**
 * Publish one file. Returns 'published' or 'already'. Throws with a clear
 * message on anything else.
 */
/**
 * The public download address of a release asset, from the GitHub API. GitHub
 * stores a name with spaces as dots, so both spellings are matched.
 */
export async function githubAssetUrl({
  repo,
  tag,
  filename,
  token,
  api = 'https://api.github.com',
  fetchImpl = fetch,
}) {
  const res = await fetchImpl(`${api}/repos/${repo}/releases/tags/${encodeURIComponent(tag)}`, {
    headers: { accept: 'application/vnd.github+json', ...(token && { authorization: `Bearer ${token}` }) },
  });
  if (!res.ok) throw new Failed(`GitHub has no release ${tag} in ${repo} (${res.status}).`);
  const release = await res.json();
  if (release.draft) throw new Failed(`GitHub release ${tag} is a draft, so its files are not public yet.`);
  const names = new Set([filename, filename.replace(/ /g, '.')]);
  const asset = (release.assets ?? []).find((a) => names.has(a.name));
  if (!asset) throw new Failed(`GitHub release ${tag} has no asset named ${filename}.`);
  return asset.browser_download_url;
}

/** Publish a build that is already public elsewhere (a GitHub release asset). */
export async function publishExternal({
  meta,
  externalUrl,
  token,
  base = 'https://nvx.sh',
  fetchImpl = fetch,
}) {
  const pub = await call(fetchImpl, base, '/api/releases/publish', token, {
    ...meta,
    external_url: externalUrl,
  });
  if (pub.status === 200) return 'already-or-published';
  if (pub.status === 201) return 'published';
  if (pub.status === 409)
    throw new Failed(
      `${meta.version} (${meta.edition}, ${meta.target}/${meta.arch}) is already published as a different build (${codeOf(pub.body) || 'conflict'}). Releases are never replaced: raise the version.`,
    );
  throw new Failed(`nvx.sh did not publish ${meta.filename}: ${pub.status} ${codeOf(pub.body)}`);
}

/**
 * Upload to nvx.sh's storage, then publish. `requireStore` refuses any
 * store but the one named and returns 'skipped' without sending anything.
 */
export async function publish({
  file,
  meta,
  token,
  base = 'https://nvx.sh',
  fetchImpl = fetch,
  requireStore,
}) {
  const up = await call(fetchImpl, base, '/api/releases/upload', token, meta);
  if (up.status === 409 && codeOf(up.body) === 'release.exists') {
    // Already published: the same build again is a harmless retry; another build fails below.
  } else if (up.status >= 200 && up.status < 300 && up.body?.upload_url) {
    if (requireStore && up.body.store !== requireStore) return 'skipped';
    // A presigned PUT signs only the host: any other header breaks the signature.
    const put = await fetchImpl(up.body.upload_url, {
      method: up.body.method ?? 'PUT',
      body: readFileSync(file),
    });
    if (!put.ok) throw new Failed(`Storage refused ${meta.filename}: ${put.status}`);
  } else {
    throw new Failed(`nvx.sh refused the upload of ${meta.filename}: ${up.status} ${codeOf(up.body)}`);
  }
  const pub = await call(fetchImpl, base, '/api/releases/publish', token, meta);
  if (pub.status === 200 || pub.status === 201) return up.status === 409 ? 'already' : 'published';
  if (pub.status === 409 && codeOf(pub.body) === 'release.no_file')
    throw new Failed(`${meta.filename} did not reach storage (release.no_file). Run the job again.`);
  if (pub.status === 409)
    throw new Failed(
      `${meta.version} (${meta.edition}, ${meta.target}/${meta.arch}) is already published as a different build (${codeOf(pub.body) || 'conflict'}). Releases are never replaced: raise the version.`,
    );
  throw new Failed(`nvx.sh did not publish ${meta.filename}: ${pub.status} ${codeOf(pub.body)}`);
}

function arg(name) {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : undefined;
}

/** The committed updater key, read from the config (or the one a test hands in with --conf). */
function committedPubkey() {
  const conf = arg('conf') ?? TAURI_CONF;
  return updaterPubkey(existsSync(conf) ? readFileSync(conf, 'utf8') : '');
}

const NO_PUBKEY =
  'tauri.conf.json has no updater public key (plugins.updater.pubkey): the installed app could not verify this build. See docs/desktop.md, Signed updates.';

/**
 * `--verify`: check every .sig under the bundle folder against the committed public key, and publish
 * nothing. The release workflow runs it right after the build, before anything becomes public.
 */
function verifyOnly() {
  const pubkey = committedPubkey();
  if (!pubkey) {
    console.error(NO_PUBKEY);
    return 1;
  }
  const dir = arg('bundle-dir') ?? BUNDLE;
  const result = verifyBundle(dir, pubkey);
  if (result.message) console.error(result.message);
  for (const c of result.checked) {
    if (c.ok) console.log(`Signature checked: ${c.name} (key ${c.keyId})`);
    else console.error(c.message);
  }
  if (!result.ok) {
    console.error(
      'The update signatures do not all match the committed public key. See docs/desktop.md, Signed updates.',
    );
    return 1;
  }
  return 0;
}

async function main() {
  if (process.argv.includes('--verify')) {
    process.exitCode = verifyOnly();
    return;
  }
  const token = process.env.NVX_RELEASE_TOKEN;
  if (!token) {
    console.log('NVX_RELEASE_TOKEN is not set: nothing published.');
    return;
  }
  const edition = arg('edition');
  const version = arg('version');
  if (!['free', 'pro'].includes(edition ?? '') || !version) {
    console.error('Usage: publish-release.mjs --edition free|pro --version 1.2.3 [--notes "…"]');
    process.exit(2);
  }
  const { target, arch } = platform();
  const bundleDir = arg('bundle-dir') ?? BUNDLE;
  const file = pickBundle(walk(bundleDir), target);
  if (!file) {
    console.error(`No updater bundle for ${target} under ${bundleDir}. Build the installers first.`);
    process.exit(1);
  }
  const sig = `${file}.sig`;
  if (!existsSync(sig)) {
    console.error(`${basename(file)} has no .sig: set the updater signing key (TAURI_SIGNING_PRIVATE_KEY).`);
    process.exit(1);
  }
  const pubkey = committedPubkey();
  if (!pubkey) {
    console.error(NO_PUBKEY);
    process.exit(1);
  }
  // GH1e: the secrets cannot be read back, so the only proof the signing key is the committed key's is
  // the signature itself. A mismatch stops here, before anything is sent anywhere.
  const checked = verifyUpdaterSignature({ file, sig: readFileSync(sig, 'utf8'), pubkey });
  if (!checked.ok) {
    console.error(`${checked.message} Nothing was published.`);
    process.exit(1);
  }
  const meta = {
    product: 'ancile',
    version,
    edition,
    channel: channelOf(version),
    target,
    arch,
    signature: readFileSync(sig, 'utf8').trim(),
    notes: arg('notes') ?? `NVX Ancile ${version}`,
    size_bytes: statSync(file).size,
    filename: basename(file),
  };
  const base = process.env.NVX_RELEASE_BASE ?? 'https://nvx.sh';
  const tag = arg('github-release');
  try {
    if (tag) {
      const externalUrl = await githubAssetUrl({
        repo: process.env.GITHUB_REPOSITORY ?? 'Envxsion/nvx_ancile',
        tag,
        filename: meta.filename,
        token: process.env.GITHUB_TOKEN,
      });
      await publishExternal({ meta, externalUrl, token, base });
      console.log(
        `Published on nvx.sh from GitHub: ${meta.filename} (${edition}, ${target}/${arch}, ${meta.channel})`,
      );
    } else if (process.argv.includes('--upload')) {
      // Pro installers go only to the private store, never to the fallback.
      const r = await publish({ file, meta, token, base, ...(edition === 'pro' && { requireStore: 'r2' }) });
      if (r === 'skipped') {
        console.log(
          `Not published: nvx.sh's release storage is not Cloudflare R2 yet, and Pro installers go only there (${meta.filename}).`,
        );
        return;
      }
      console.log(
        `${r === 'already' ? 'Already published' : 'Published'}: ${meta.filename} (${edition}, ${target}/${arch}, ${meta.channel})`,
      );
    } else {
      console.error(
        'Say where the file is: --github-release <tag> (public asset) or --upload (send it to nvx.sh).',
      );
      process.exit(2);
    }
  } catch (err) {
    console.error(err instanceof Failed ? err.message : String(err));
    process.exit(1);
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) await main();
