import type { NextConfig } from 'next';
import { parseWebConfig } from './src/shared/config/env';

// Validated once at start-up (build or dev). A bad API_ORIGIN stops the build with a clear message.
const config = parseWebConfig(process.env);

const nextConfig: NextConfig = {
  reactStrictMode: true,
  transpilePackages: ['@kizuna/ui'],
  // `pnpm dev:phone` (W11-4). Only `next dev` reads it, and it is empty in production.
  allowedDevOrigins: config.devHosts,
  // The button of Next.js would lie over "Home" in the tab bar.
  ...(config.devHosts.length > 0 ? { devIndicators: false } : {}),
  // Same-origin proxy: the browser only ever calls /api/*, so there is no CORS (account.md 7.4).
  async rewrites() {
    return [{ source: '/api/:path*', destination: `${config.apiOrigin}/:path*` }];
  },
};

export default nextConfig;
