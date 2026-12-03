import path from 'node:path';

import { loadEnvConfig } from '@next/env';
import type { NextConfig } from 'next';

// One .env for the whole repo (keeper, scripts and app) lives at its root.
loadEnvConfig(path.join(import.meta.dirname, '..'));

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
