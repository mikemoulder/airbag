'use client';

// The program's recent history, decoded on the server (see lib/activity-server.ts).

import useSWR from 'swr';

import type { ActivityItem } from '@/lib/activity-server';
import { fromWire } from '@/lib/wire';

export type { ActivityItem };

export function useActivity() {
  return useSWR<ActivityItem[]>(
    'airbag:activity',
    async () => {
      const res = await fetch('/api/activity');
      const body = fromWire<{ items?: ActivityItem[]; error?: string }>(await res.text());
      if (!res.ok || !body.items) throw new Error(body.error ?? `activity ${res.status}`);
      return body.items;
    },
    { refreshInterval: 12_000, dedupingInterval: 4_000, keepPreviousData: true },
  );
}
