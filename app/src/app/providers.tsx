'use client';

import { type ReactNode, useEffect } from 'react';
import { SWRConfig } from 'swr';
import { ClientProvider } from '@solana/react';

import { registerDemoWallet } from '@/lib/demo-wallet';
import { client } from '@/lib/kit';

export function Providers({ children }: { children: ReactNode }) {
  useEffect(() => {
    void registerDemoWallet();
  }, []);
  return (
    <ClientProvider client={client}>
      <SWRConfig value={{ revalidateOnFocus: true, shouldRetryOnError: true, errorRetryInterval: 8_000 }}>
        {children}
      </SWRConfig>
    </ClientProvider>
  );
}
