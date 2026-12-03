'use client';

import type { ReactNode } from 'react';
import { SWRConfig } from 'swr';
import { ClientProvider } from '@solana/react';

import { client } from '@/lib/kit';

export function Providers({ children }: { children: ReactNode }) {
  return (
    <ClientProvider client={client}>
      <SWRConfig value={{ revalidateOnFocus: true, shouldRetryOnError: true, errorRetryInterval: 8_000 }}>
        {children}
      </SWRConfig>
    </ClientProvider>
  );
}
