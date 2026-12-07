import path from 'node:path';

import { loadEnvConfig } from '@next/env';
import type { NextConfig } from 'next';

// One .env for the whole repo (keeper, scripts and app) lives at its root. Next has already
// loaded app/ by now and caches that first load, so the root is loaded with forceReload:
// without it the server silently fell back to public devnet. A host such as Vercel sets real
// environment variables, which no file overrides.
loadEnvConfig(path.join(import.meta.dirname, '..'), process.env.NODE_ENV !== 'production', undefined, true);

const config: NextConfig = {
  // The program client is TypeScript source in the workspace, not a built package.
  transpilePackages: ['@airbag/client'],
  turbopack: { root: path.join(import.meta.dirname, '..') },
  outputFileTracingRoot: path.join(import.meta.dirname, '..'),
  reactStrictMode: true,
  poweredByHeader: false,
  // The dev badge sits over the page's lower-left corner and skews the design checks.
  devIndicators: false,
};

export default config;
