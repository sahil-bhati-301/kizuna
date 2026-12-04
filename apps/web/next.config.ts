import type { NextConfig } from 'next';
import { parseWebConfig } from './src/shared/config/env';

// Validated once at start-up (build or dev). A bad API_ORIGIN stops the build with a clear message.
const config = parseWebConfig(process.env);

const nextConfig: NextConfig = {
  reactStrictMode: true,
  transpilePackages: ['@kizuna/ui'],
  // Same-origin proxy: the browser only ever calls /api/*, so there is no CORS (account.md 7.4).
  async rewrites() {
    return [{ source: '/api/:path*', destination: `${config.apiOrigin}/:path*` }];
  },
};

export default nextConfig;
