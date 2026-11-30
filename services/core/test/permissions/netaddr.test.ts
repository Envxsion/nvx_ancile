/**
 * ------------------------------------------------------------------
 *  Title    |  Network addresses: every spelling folds to the same place
 *  Ref      |  permissions/netaddr.ts · SC6
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  The kinds a host can be (metadata, this computer, the
 *           |  local network, link-local, reserved, public), read from
 *           |  every spelling an attacker might use.
 * ------------------------------------------------------------------
 */

import { describe, expect, it } from 'vitest';
import { addressKind, hostKind, parseIPv4, parseIPv6 } from '../../src/permissions/netaddr';

describe('parseIPv4', () => {
  it.each([
    ['127.0.0.1', [127, 0, 0, 1]],
    ['2130706433', [127, 0, 0, 1]],
    ['0x7f000001', [127, 0, 0, 1]],
    ['0177.0.0.01', [127, 0, 0, 1]],
    ['127.1', [127, 0, 0, 1]],
    ['127.0.1', [127, 0, 0, 1]],
    ['0xa9.0xfe.0xa9.0xfe', [169, 254, 169, 254]],
    ['169.254.43518', [169, 254, 169, 254]],
    ['2852039166', [169, 254, 169, 254]],
    ['0x00000000a9fea9fe', [169, 254, 169, 254]],
    ['10.0.0.1.', [10, 0, 0, 1]],
  ])('%s', (text, bytes) => expect(parseIPv4(text)).toEqual(bytes));

  it.each(['256.0.0.1', '1.2.3.4.5', '08.0.0.1', '0xg1', 'example.com', '', '4294967296', '1..2'])(
    '%s is not one',
    (text) => expect(parseIPv4(text)).toBeNull(),
  );
});

describe('parseIPv6', () => {
  it('reads ::, zones, brackets and a dotted tail', () => {
    expect(parseIPv6('::1')?.slice(14)).toEqual([0, 1]);
    expect(parseIPv6('[::1]')?.[15]).toBe(1);
    expect(parseIPv6('fe80::1%eth0')?.slice(0, 2)).toEqual([0xfe, 0x80]);
    expect(parseIPv6('::ffff:169.254.169.254')?.slice(10)).toEqual([255, 255, 169, 254, 169, 254]);
    expect(parseIPv6('1:2:3:4:5:6:7:8')).toHaveLength(16);
  });
  it.each(['1:2:3', '1::2::3', 'gggg::1', '1:2:3:4:5:6:7:8:9', '::1.2.3'])('%s is not one', (t) =>
    expect(parseIPv6(t)).toBeNull(),
  );
});

describe('addressKind', () => {
  it.each([
    ['169.254.169.254', 'metadata'],
    ['169.254.170.2', 'metadata'],
    ['100.100.100.200', 'metadata'],
    ['fd00:ec2::254', 'metadata'],
    ['::ffff:a9fe:a9fe', 'metadata'],
    ['::ffff:169.254.169.254', 'metadata'],
    ['64:ff9b::a9fe:a9fe', 'metadata'],
    ['2002:a9fe:a9fe::1', 'metadata'],
    ['127.0.0.1', 'loopback'],
    ['0.0.0.0', 'loopback'],
    ['::1', 'loopback'],
    ['::', 'loopback'],
    ['::127.0.0.1', 'loopback'],
    ['10.20.30.40', 'private'],
    ['172.16.0.1', 'private'],
    ['172.31.255.255', 'private'],
    ['192.168.0.1', 'private'],
    ['100.64.0.1', 'private'],
    ['fd12:3456::1', 'private'],
    ['fec0::1', 'private'],
    ['169.254.1.1', 'link_local'],
    ['fe80::1', 'link_local'],
    ['224.0.0.1', 'reserved'],
    ['255.255.255.255', 'reserved'],
    ['ff02::1', 'reserved'],
    ['192.0.0.8', 'reserved'],
    ['8.8.8.8', 'public'],
    ['172.32.0.1', 'public'],
    ['100.128.0.1', 'public'],
    ['2606:4700::1111', 'public'],
    ['198.18.0.1', 'public'],
  ])('%s is %s', (ip, kind) => expect(addressKind(ip)).toBe(kind));

  it('a name is not an address', () => expect(addressKind('example.com')).toBeNull());
});

describe('hostKind', () => {
  it.each([
    ['metadata.google.internal', 'metadata'],
    ['METADATA.GOOGLE.INTERNAL.', 'metadata'],
    ['metadata', 'metadata'],
    ['169.254.169.254.nip.io', 'metadata'],
    ['a9fea9fe.nip.io', 'metadata'],
    ['localhost', 'loopback'],
    ['app.localhost', 'loopback'],
    ['foo.localtest.me', 'loopback'],
    ['host.docker.internal', 'loopback'],
    ['[::1]', 'loopback'],
    ['10-0-0-1.sslip.io', 'private'],
    ['printer.local', 'private'],
    ['nas.home.arpa', 'private'],
    ['db', 'private'],
  ])('%s is %s', (host, kind) => expect(hostKind(host)).toBe(kind));

  it.each(['example.com', 'api.github.com', 'nip.io'])('%s needs DNS to place', (host) =>
    expect(hostKind(host)).toBeNull(),
  );
});
