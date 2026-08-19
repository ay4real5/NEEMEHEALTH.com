'use client';

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { ApiRequestError } from '@/lib/api-client';

/**
 * App-wide providers.
 *
 * The query defaults are set for a clinical dashboard rather than a content
 * site: PHI is never cached long, a 401/403 is never retried (retrying an
 * authorisation failure just generates audit noise), and data refetches when
 * the operator returns to the tab - a supervisor who has been away needs the
 * current board, not the one from twenty minutes ago.
 */
export function Providers({ children }: { children: React.ReactNode }) {
  const router = useRouter();

  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            staleTime: 30_000,
            // PHI is dropped from the client cache quickly.
            gcTime: 5 * 60_000,
            refetchOnWindowFocus: true,
            retry: (failureCount, error) => {
              if (error instanceof ApiRequestError) {
                if (['UNAUTHORIZED', 'FORBIDDEN', 'NOT_FOUND'].includes(error.code)) {
                  return false;
                }
              }
              return failureCount < 2;
            },
          },
          mutations: { retry: false },
        },
      }),
  );

  useEffect(() => {
    // The API client raises this when a refresh fails - the session is over.
    const onExpired = () => {
      queryClient.clear();
      router.push('/login?reason=expired');
    };
    window.addEventListener('alora:session-expired', onExpired);
    return () => window.removeEventListener('alora:session-expired', onExpired);
  }, [queryClient, router]);

  return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
}
