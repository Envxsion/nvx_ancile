/**
 * The Rust crates in the licence file (TS3): the closure of the desktop crate and the terminal helper from
 * `cargo metadata`, their licence text, and a generator that fails on a licence it does not know.
 */
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import {
  cargoLicence,
  classify,
  generate,
  groupRust,
  rustPackages,
  standardText,
} from './third-party-licenses.mjs';

/** `cargo metadata` output, small: two first-party crates and what they pull in. */
function fakeCargo(dir, crates) {
  const id = (n) => `registry+x#${n}@1.0.0`;
  const packages = [
    {
      id: 'path+desktop',
      name: 'ancile-desktop',
      version: '0.1.2',
      license: 'GPL-3.0-or-later',
      manifest_path: join(dir, 'desktop', 'Cargo.toml'),
    },
    {
      id: 'path+pty',
      name: 'ancile-pty',
      version: '0.1.2',
      license: 'GPL-3.0-or-later',
      manifest_path: join(dir, 'pty', 'Cargo.toml'),
    },
  ];
  for (const [name, c] of Object.entries(crates)) {
    const crateDir = join(dir, 'registry', `${name}-1.0.0`);
    mkdirSync(crateDir, { recursive: true });
    for (const [file, text] of Object.entries(c.files ?? {})) writeFileSync(join(crateDir, file), text);
    packages.push({
      id: id(name),
      name,
      version: '1.0.0',
      license: c.license,
      authors: ['A Person <a@example.org>'],
      repository: `https://example.org/${name}`,
      manifest_path: join(crateDir, 'Cargo.toml'),
    });
  }
  const kinds = (k) => [{ kind: k, target: null }];
  const nodes = [
    {
      id: 'path+desktop',
      deps: [
        { pkg: id('serde'), dep_kinds: kinds(null) },
        { pkg: id('cc'), dep_kinds: kinds('build') },
      ],
    },
    {
      id: 'path+pty',
      deps: [
        { pkg: id('portable-pty'), dep_kinds: kinds(null) },
        { pkg: id('tempfile'), dep_kinds: kinds('dev') },
      ],
    },
    ...Object.keys(crates).map((n) => ({
      id: id(n),
      deps: n === 'portable-pty' ? [{ pkg: id('serde'), dep_kinds: kinds(null) }] : [],
    })),
  ];
  return { packages, workspace_members: ['path+desktop', 'path+pty'], resolve: { nodes } };
}

const MIT_TEXT =
  'MIT License\n\nCopyright (c) 2020 A Person\n\nPermission is hereby granted, free of charge, to any person obtaining a copy';
const crates = {
  serde: {
    license: 'MIT OR Apache-2.0',
    files: { 'LICENSE-MIT': MIT_TEXT, 'LICENSE-APACHE': 'Apache License\nVersion 2.0' },
  },
  'portable-pty': { license: 'MIT', files: { LICENSE: MIT_TEXT } },
  cc: { license: 'MIT OR Apache-2.0', files: { 'LICENSE-MIT': MIT_TEXT } },
  tempfile: { license: 'MIT OR Apache-2.0', files: { 'LICENSE-MIT': MIT_TEXT } },
};

async function run(meta, dir) {
  const sidecars = join(dir, 'sidecars');
  mkdirSync(sidecars, { recursive: true });
  const out = join(dir, 'out.txt');
  const r = await generate({ root: dir, sidecars, opencode: join(dir, 'oc'), out, cargoMetadata: meta });
  return { r, out };
}

describe('Rust crates', () => {
  it('writes older separators as OR', () => {
    assert.equal(cargoLicence('MIT/Apache-2.0'), 'MIT OR Apache-2.0');
    assert.equal(cargoLicence('Apache-2.0 / MIT'), 'Apache-2.0 OR MIT');
    assert.equal(classify(cargoLicence('Unlicense/MIT')).status, 'allowed');
    assert.equal(classify('CDLA-Permissive-2.0').status, 'allowed');
  });

  it('lists the normal closure of both crates, not build or test crates, and not the crates themselves', () => {
    const dir = mkdtempSync(join(tmpdir(), 'tpl-rust-'));
    const list = rustPackages(fakeCargo(dir, crates));
    assert.deepEqual(list.map((e) => e.name).sort(), ['portable-pty', 'serde']);
    const serde = list.find((e) => e.name === 'serde');
    assert.deepEqual([...serde.usedBy].sort(), ['desktop', 'pty']);
    assert.deepEqual([...list.find((e) => e.name === 'portable-pty').usedBy], ['pty']);
    assert.deepEqual(serde.files.map((f) => f.name).sort(), ['LICENSE-APACHE', 'LICENSE-MIT']);
  });

  it('crates with the same text are printed once with their names', () => {
    const dir = mkdtempSync(join(tmpdir(), 'tpl-rust-'));
    const same = {
      license: 'MIT OR Apache-2.0',
      files: { 'LICENSE-MIT': MIT_TEXT, 'LICENSE-APACHE': 'Apache License\nVersion 2.0' },
    };
    const grouped = groupRust(rustPackages(fakeCargo(dir, { ...crates, 'portable-pty': same })));
    assert.equal(grouped.length, 1);
    assert.match(grouped[0].note, /portable-pty 1\.0\.0/);
    assert.match(grouped[0].note, /serde 1\.0\.0/);
  });

  it('puts the crates and their licence text into the installer file', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'tpl-rust-'));
    const { r, out } = await run(fakeCargo(dir, crates), dir);
    assert.deepEqual(r.problems, []);
    const text = readFileSync(out, 'utf8');
    assert.match(text, /RUST CRATES/);
    assert.match(text, /portable-pty 1\.0\.0/);
    assert.match(text, /Copyright \(c\) 2020 A Person/);
    assert.match(text, /Rust crates \(desktop app and terminal helper\): 2/);
  });

  it('fails on a licence that is not on the list, and on one that is denied', async () => {
    for (const licence of ['Sleepycat', 'AGPL-3.0-only', 'Custom-Terms']) {
      const dir = mkdtempSync(join(tmpdir(), 'tpl-rust-'));
      const { r } = await run(
        fakeCargo(dir, { ...crates, serde: { license: licence, files: { LICENSE: 'some terms' } } }),
        dir,
      );
      assert.equal(r.problems.length, 1, licence);
      assert.match(r.problems[0], /serde@1\.0\.0: (unknown|denied) licence/);
    }
  });

  it('fails on a crate with no licence field', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'tpl-rust-'));
    const { r } = await run(fakeCargo(dir, { ...crates, serde: { license: null, files: {} } }), dir);
    assert.ok(r.problems.some((p) => p.startsWith('serde@1.0.0: unknown licence')));
  });

  it('a crate with no licence file gets the standard text, and MPL-2.0 has one', async () => {
    assert.match(standardText('MPL-2.0', ''), /Mozilla Public License Version 2\.0/);
    assert.match(standardText('MIT', 'A Person'), /Copyright \(c\) A Person/);
    const dir = mkdtempSync(join(tmpdir(), 'tpl-rust-'));
    const { r, out } = await run(
      fakeCargo(dir, { ...crates, serde: { license: 'MPL-2.0', files: {} } }),
      dir,
    );
    assert.deepEqual(r.problems, []);
    assert.match(readFileSync(out, 'utf8'), /Mozilla Public License Version 2\.0/);
  });
});
