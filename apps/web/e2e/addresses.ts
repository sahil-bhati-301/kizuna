import { networkInterfaces } from 'node:os';

export const WEB_PORT = 3100;
export const API_PORT = 3101;

/**
 * This machine's address in its network. Plain HTTP on it is no secure page for a browser, unlike
 * `localhost`: what a phone gets from `pnpm dev:phone`.
 */
export const NETWORK_HOST = Object.values(networkInterfaces())
  .flatMap((list) => list ?? [])
  .find((a) => a.family === 'IPv4' && !a.internal)!.address;
