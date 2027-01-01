import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { choices, homeAddress, ownAddresses, phoneSettings } from './dev-phone.mjs';

const script = fileURLToPath(new URL('./dev-phone.mjs', import.meta.url));
const ip = (address, more) => ({ address, family: 'IPv4', internal: false, ...more });
// A usual Windows laptop with Docker Desktop.
const laptop = ownAddresses({
  'Loopback Pseudo-Interface 1': [ip('127.0.0.1', { internal: true })],
  'vEthernet (WSL (Hyper-V firewall))': [ip('172.28.96.1')],
  'VirtualBox Host-Only Network': [ip('192.168.56.1')],
  'Wi-Fi': [ip('fe80::1', { family: 'IPv6' }), ip('192.168.1.20')],
});

test('picks the address that a phone can reach, not one inside the computer', () => {
  assert.equal(homeAddress(laptop, '192.168.1.20'), '192.168.1.20');
  assert.equal(homeAddress(laptop, null), '192.168.1.20');
  assert.equal(homeAddress(laptop, '172.28.96.1'), '192.168.1.20');
  const cable = [...laptop, { name: 'Ethernet', address: '10.0.0.7' }];
  assert.equal(homeAddress(cable, '10.0.0.7'), '10.0.0.7');
  // A VPN is on: the internet goes through it, the phone does not.
  assert.equal(
    homeAddress([...laptop, { name: 'tun0', address: '10.8.0.2' }], '10.8.0.2'),
    '192.168.1.20',
  );
});

test('never picks a public address by itself, and knows when there is no network', () => {
  assert.equal(homeAddress([{ name: 'eth0', address: '203.0.113.9' }], '203.0.113.9'), null);
  assert.equal(homeAddress([{ name: 'eth0', address: '172.32.0.1' }], null), null);
  assert.equal(homeAddress([], null), null);
});

test('does not offer a public address either, as that would open the app to the internet', () => {
  const addresses = [...laptop, { name: 'Ethernet', address: '203.0.113.9' }];
  assert.deepEqual(choices(addresses), laptop);
});

test('sign-in links use the address of the phone, and the API stays inside the computer', () => {
  const env = phoneSettings('192.168.1.20');
  assert.equal(env.WEB_ORIGINS, 'http://192.168.1.20:3000,http://localhost:3000');
  assert.equal(env.HOST, '127.0.0.1');
});

test('refuses production, and an address that is not its own', () => {
  const run = (env, ...args) =>
    spawnSync(process.execPath, [script, ...args], {
      env: { ...process.env, ...env },
      encoding: 'utf8',
    });
  const production = run({ NODE_ENV: 'production' });
  assert.equal(production.status, 1);
  assert.match(production.stderr, /development only/);
  const wrong = run({ NODE_ENV: '' }, '203.0.113.9');
  assert.equal(wrong.status, 1);
  assert.match(wrong.stderr, /not an address of this computer in a home network/);
});
