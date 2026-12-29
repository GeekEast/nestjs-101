import { useLayoutEffect, useState, type ReactNode } from 'react';
import { QueryCache, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useLocation, useNavigationType } from 'react-router';
import { SessionChanged } from './booking';

// The keyed owner lives exactly as long as one verified portal, clinic, role and member.
export function SessionProvider({
  checking,
  recheck,
  children,
}: {
  checking: boolean;
  recheck: () => void;
  children: ReactNode;
}) {
  const [client] = useState(() => {
    // Do not loop if this resource stays forbidden after a successful session check.
    const denied = new WeakSet();
    return new QueryClient({
      queryCache: new QueryCache({
        onSuccess(_data, query) {
          denied.delete(query);
        },
        onError(error, query) {
          if (error instanceof SessionChanged && !denied.has(query)) {
            denied.add(query);
            recheck();
          }
        },
      }),
      defaultOptions: {
        queries: {
          retry: false,
          staleTime: 0,
          gcTime: 60000,
          refetchOnWindowFocus: false,
          refetchOnReconnect: false,
        },
      },
    });
  });
  const location = useLocation();
  const navigation = useNavigationType();
  useLayoutEffect(() => () => client.clear(), [client]);
  useLayoutEffect(() => {
    if (checking) void client.cancelQueries();
  }, [checking, client]);
  useLayoutEffect(() => {
    if (location.hash) document.getElementById(location.hash.slice(1))?.scrollIntoView();
    else if (navigation !== 'REPLACE') window.scrollTo(0, 0);
  }, [location.pathname, location.search, location.hash, navigation]);
  return (
    <QueryClientProvider client={client}>
      {checking && (
        <div role="status" className="session-progress">
          <span className="sr-only">Checking your session</span>
        </div>
      )}
      <div className="session-workspace" inert={checking}>
        {children}
      </div>
    </QueryClientProvider>
  );
}
