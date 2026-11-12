import type { FindUserResponse } from 'shared';
import type z from 'zod';

type CachedUser = z.infer<typeof FindUserResponse>;

const SESSION_KEY = 'user-info';

// One /users/me fetch per browser session — every header reads this instead of re-fetching.
export function writeUserSession(user: CachedUser) {
  try {
    sessionStorage.setItem(SESSION_KEY, JSON.stringify(user));
  } catch {
    // sessionStorage unavailable — callers just refetch next time
  }
}

export function readUserSession(): CachedUser | null {
  try {
    const raw = sessionStorage.getItem(SESSION_KEY);
    return raw ? JSON.parse(raw) as CachedUser : null;
  } catch {
    return null;
  }
}

export function clearUserSession() {
  try {
    sessionStorage.removeItem(SESSION_KEY);
  } catch {
    // nothing to clear
  }
}

// The api sets a readable `signed_in=1` cookie next to the httpOnly login cookies. It holds no
// secret: it only lets the UI decide whether to show logged-in chrome without a round trip.
// Anything that matters is still checked by the api.
export function isSignedIn(): boolean {
  return document.cookie.split('; ').includes('signed_in=1');
}
