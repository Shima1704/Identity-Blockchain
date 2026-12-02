import axios from "axios";

/**
 * Sessions: a short-lived access token (15 min, kept by the page) plus a refresh token in an
 * HttpOnly cookie that page scripts cannot read. When the API answers 401, the page asks for a new
 * access token once and repeats the request; only if that fails is the user signed out.
 *
 * Every request goes to this site's own /api path (next.config.js forwards it to the backend), so
 * the cookie is first-party and browsers that block third-party cookies keep the session.
 */
export const API_BASE = "";

/**
 * File uploads skip the proxy (it refuses bodies of a few MB) and go straight to the backend.
 * They authenticate with the access token only, so they need no cookie.
 */
export const DIRECT_API_BASE = (process.env.NEXT_PUBLIC_API_URL || "").replace(/\/+$/, "");

type Store = { get: () => string | null; set: (data: any) => void };

/**
 * Returns a function that fetches a new access token (or null when the session is over).
 * Concurrent calls share one request, and tabs of the same browser take turns (Web Locks), so
 * the single-use refresh token is never sent twice at once.
 */
export function createRefresher(path: string, store: Store) {
  let inflight: Promise<string | null> | null = null;

  const exchange = async (stale: string | null): Promise<string | null> => {
    // Another tab may have refreshed while this one waited for the lock.
    const current = store.get();
    if (current && current !== stale) return current;
    try {
      const { data } = await axios.post(`${API_BASE}${path}`, null, { timeout: 15_000, withCredentials: true });
      store.set(data);
      return data.access_token as string;
    } catch {
      // A tab that lost a simultaneous refresh still finds the winner's token.
      const after = store.get();
      return after && after !== stale ? after : null;
    }
  };

  return (stale: string | null): Promise<string | null> => {
    if (!inflight) {
      const locks = typeof navigator !== "undefined" ? (navigator as any).locks : undefined;
      const run = locks?.request
        ? (locks.request(`vnchain-refresh:${path}`, () => exchange(stale)) as Promise<string | null>)
        : exchange(stale);
      inflight = run.finally(() => { inflight = null; });
    }
    return inflight;
  };
}

/** Repeats a request that failed with 401 once, with a fresh access token. */
export function shouldRetry(err: any): boolean {
  return err?.response?.status === 401 && err.config && !err.config.__retried;
}
