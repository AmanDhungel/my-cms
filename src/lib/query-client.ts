import { MutationCache, QueryClient, isServer } from "@tanstack/react-query"

/**
 * The owner / supervisor sidebar badges (`useNavCounts` in lib/queries.ts).
 * Kept here rather than with the other keys so the root providers don't pull
 * the whole hooks module into every page just to name it.
 */
export const NAV_COUNTS_KEY = ["nav-counts"] as const

function makeQueryClient() {
  const client: QueryClient = new QueryClient({
    // Almost any write can move a sidebar count — a ticket closed, a bill
    // issued, a request decided — so every successful one marks the counts
    // stale here, once, instead of in each hook. Nothing is fetched unless a
    // sidebar is mounted to show them.
    mutationCache: new MutationCache({
      onSuccess: () => {
        void client.invalidateQueries({ queryKey: NAV_COUNTS_KEY })
      },
    }),
    defaultOptions: {
      queries: {
        // Avoids refetching immediately on the client for data the server
        // already rendered.
        staleTime: 60 * 1000,
        refetchOnWindowFocus: false,
        retry: 1,
      },
    },
  })
  return client
}

let browserQueryClient: QueryClient | undefined

export function getQueryClient() {
  // The server must never share a client between requests; the browser must
  // never create a new one on re-render (it would drop the cache).
  if (isServer) return makeQueryClient()
  return (browserQueryClient ??= makeQueryClient())
}
