'use client';

// The program's usage since launch (lib/usage.ts), counted on the server from every event.

import useSWR from 'swr';

import type { Usage } from '@/lib/usage';
import { fromWire } from '@/lib/wire';

export type UsageReport = { usage: Usage; eventsOnChain: bigint; complete: boolean };

export function useUsage() {
  return useSWR<UsageReport>(
    'airbag:usage',
    async () => {
      const res = await fetch('/api/activity/usage');
      const body = fromWire<Partial<UsageReport> & { error?: string }>(await res.text());
      if (!res.ok || !body.usage) throw new Error(body.error ?? `usage ${res.status}`);
      return body as UsageReport;
    },
    // A cold server reads history in steps; ask again soon until the count is complete.
    { refreshInterval: (r) => (r?.complete ? 30_000 : 4_000), keepPreviousData: true },
  );
}
