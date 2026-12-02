// IK1: the Cockpit's own host name in the launcher scripts. They make the label (the same file Core reads), print the
// address a browser is opened on, and put the address of a pairing on it.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, test } from 'node:test';
import {
  cockpitAddress,
  cockpitHostName,
  cockpitLabelFrom,
  ensureCockpitLabel,
  pairUrl,
  readCockpitLabel,
} from '../local-api.mjs';

const dirs = [];
const tmp = () => {
  const d = mkdtempSync(join(tmpdir(), 'ancile-label-'));
  dirs.push(d);
  return d;
};
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

test('a label is 16 characters of the agreed alphabet, with the same arithmetic as Core and the desktop', () => {
  assert.equal(cockpitLabelFrom(Buffer.alloc(10)), 'aaaaaaaaaaaaaaaa');
  assert.equal(cockpitLabelFrom(Buffer.alloc(10, 0xff)), '7777777777777777');
  assert.equal(
    cockpitLabelFrom(Buffer.from([0x00, 0x44, 0x32, 0x14, 0xc7, 0x42, 0x54, 0xb6, 0x35, 0xcf])),
    'abcdefghijklmnop',
  );
});

test('it is made once for a data folder, read again after, and replaced when it is not a label', () => {
  const dir = tmp();
  assert.equal(readCockpitLabel(dir), null);
  const first = ensureCockpitLabel(dir);
  assert.match(first, /^[a-z2-7]{16}$/);
  assert.equal(ensureCockpitLabel(dir), first);
  assert.equal(readFileSync(join(dir, 'cockpit-host'), 'utf8'), `${first}\n`);
  writeFileSync(join(dir, 'cockpit-host'), 'not a label');
  const second = ensureCockpitLabel(dir);
  assert.match(second, /^[a-z2-7]{16}$/);
  assert.equal(readCockpitLabel(dir), second);
});

test('a browser is sent to the Cockpit’s own name and never to localhost, keeping the port', () => {
  const dir = tmp();
  const label = ensureCockpitLabel(dir);
  const own = cockpitHostName(label);
  assert.equal(cockpitAddress('http://localhost:7701', dir), `http://${own}:7701/`);
  assert.equal(cockpitAddress('http://127.0.0.1:7700/x?y=1', dir), `http://${own}:7700/x?y=1`);
  // Anything that is not a loopback name is left alone, and so is a folder with no label.
  assert.equal(cockpitAddress('https://ancile.example.com', dir), 'https://ancile.example.com');
  assert.equal(cockpitAddress('http://localhost:7701', tmp()), 'http://localhost:7701');
});

test('the pairing address a browser opens is on the Cockpit’s own name', async () => {
  const dir = tmp();
  const own = cockpitHostName(ensureCockpitLabel(dir));
  const real = globalThis.fetch;
  globalThis.fetch = async () =>
    new Response(JSON.stringify({ code: 'c'.repeat(43), expires_in_s: 60 }), { status: 201 });
  try {
    const url = await pairUrl({
      coreUrl: 'http://127.0.0.1:7700',
      key: 'k'.repeat(43),
      where: 'http://localhost:7701',
      dataDir: dir,
    });
    assert.ok(url.startsWith(`http://${own}:7701/api/v1/session/pair?code=`), url);
    // Without a data folder it is where it was asked to be (scripts that pair themselves, on loopback).
    const plain = await pairUrl({ coreUrl: 'http://127.0.0.1:7700', key: 'k'.repeat(43) });
    assert.ok(plain.startsWith('http://127.0.0.1:7700/api/v1/session/pair?code='), plain);
  } finally {
    globalThis.fetch = real;
  }
});
