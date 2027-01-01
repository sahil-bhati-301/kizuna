#!/usr/bin/env node
// `pnpm dev` for a phone in the same home network (W11-4; docs/runbooks/devices.md):
//   pnpm dev:phone              finds this computer's address, prints it and starts the app
//   pnpm dev:phone 192.168.1.20 uses this address, if the wrong one was found
// Development only. Anyone in the network can open the app and its mailbox while it runs.
import { spawn } from 'node:child_process';
import { createSocket } from 'node:dgram';
import { networkInterfaces } from 'node:os';
import { pathToFileURL } from 'node:url';

const PORT = 3000;
/** Networks that exist only inside this computer, and VPNs: a phone cannot reach them. */
const NOT_HOME = /vethernet|virtual|vmware|vbox|wsl|docker|^br-|^veth|^virbr|tailscale|^tun|^utun/i;
/** Addresses of home networks (RFC 1918); never one that the internet can reach. */
const isPrivate = (ip) => /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ip);

/** This computer's IPv4 addresses: `[{ name, address }]`, without the loopback. */
export const ownAddresses = (interfaces = networkInterfaces()) =>
  Object.entries(interfaces).flatMap(([name, list]) =>
    (list ?? [])
      .filter((a) => a.family === 'IPv4' && !a.internal)
      .map(({ address }) => ({ name, address })),
  );

/**
 * The address a phone can open: the one this computer uses to reach the internet (`routed`) if it is
 * a home address, else the likeliest other one. Null if there is none.
 */
export function homeAddress(addresses, routed) {
  const home = addresses.filter((a) => isPrivate(a.address) && !NOT_HOME.test(a.name));
  const best =
    home.find((a) => a.address === routed) ??
    home.find((a) => a.address.startsWith('192.168.')) ??
    home[0];
  return best?.address ?? null;
}

/** What `pnpm dev` needs besides its own settings. Sign-in links use the first origin. */
export const phoneSettings = (address) => ({
  WEB_ORIGINS: `http://${address}:${PORT},http://localhost:${PORT}`,
  DEV_PHONE_HOST: address,
  // The phone talks to the website only, which passes requests on. Nobody else needs the API.
  HOST: '127.0.0.1',
  API_ORIGIN: 'http://127.0.0.1:3001',
});

/** The address of the connection that leads to the internet. Connecting UDP sends nothing. */
const routedAddress = () =>
  new Promise((resolve) => {
    const socket = createSocket('udp4');
    const done = (address) => {
      socket.close();
      resolve(address);
    };
    socket.once('error', () => done(null));
    socket.connect(53, '1.1.1.1', () => done(socket.address().address));
  });

/** The addresses somebody may ask for: all but public ones, which would open the app to everybody. */
export const choices = (addresses) => addresses.filter((a) => isPrivate(a.address));

/** The address for the phone; `wanted` must be one of the choices. */
export async function findAddress(wanted) {
  const addresses = ownAddresses();
  if (!wanted) return homeAddress(addresses, await routedAddress());
  return choices(addresses).some((a) => a.address === wanted) ? wanted : null;
}

async function main() {
  if (process.env.NODE_ENV === 'production') {
    console.error('dev:phone is for development only: NODE_ENV is "production".');
    return 1;
  }
  const wanted = process.argv[2];
  const address = await findAddress(wanted);
  const others = choices(ownAddresses()).filter((a) => a.address !== address);
  const list = others.map((a) => `  ${a.address}  (${a.name})`).join('\n');
  if (!address) {
    console.error(
      wanted
        ? `${wanted} is not an address of this computer in a home network.`
        : 'No home network found. Connect this computer to your Wi-Fi and try again.',
    );
    if (list) console.error(`Possible addresses are:\n${list}`);
    return 1;
  }
  console.log(`
Open this on your phone, in the same Wi-Fi, once the app is ready:

  http://${address}:${PORT}

Your sign-in link is then at http://${address}:${PORT}/dev/mailbox
Anyone in this network can open the app while it runs, so use it at home only.
Stop it with Ctrl+C.
`);
  if (list) console.log(`If the phone finds nothing, try: pnpm dev:phone <address>\n${list}\n`);

  // A shell, as pnpm is a .cmd file on Windows. Ctrl+C reaches the child too: wait for it.
  process.on('SIGINT', () => {});
  const child = spawn('pnpm dev', {
    env: { ...process.env, ...phoneSettings(address) },
    stdio: 'inherit',
    shell: true,
  });
  return new Promise((resolve) => child.once('exit', (code) => resolve(code ?? 1)));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  process.exitCode = await main();
