import { PAYMENTS_URL } from '../data/products';

// Where to send someone once they've logged in or signed up — e.g. the payments site's purchase page
// when a signed-out buyer clicked "Buy". Arrives as ?returnTo= on /login or /signup and is kept in
// sessionStorage, because the signup journey rewrites its own query string (?step=) as it goes.
const SESSION_KEY = 'auth-return-to';
const PARAM = 'returnTo';

// Only our own pages or the payments site: anything else would make /login an open redirect.
export function safeReturnTo(raw: string | null | undefined): string | null {
  if (!raw) return null;
  if (raw.startsWith('/') && !raw.startsWith('//')) return raw;
  try {
    const url = new URL(raw);
    const allowed = [window.location.origin, new URL(PAYMENTS_URL).origin];
    return allowed.includes(url.origin) ? url.toString() : null;
  } catch {
    return null;
  }
}

function read(): string | null {
  try {
    return safeReturnTo(sessionStorage.getItem(SESSION_KEY));
  } catch {
    return null;
  }
}

/**
 * Call on /login and /signup mount. A ?returnTo= in the URL is remembered; arriving without one
 * (the header's Log In link, say) forgets any left over from an abandoned attempt, so a later
 * ordinary login doesn't jump to an old purchase page.
 */
export function rememberReturnTo(params: URLSearchParams) {
  const target = safeReturnTo(params.get(PARAM));
  try {
    if (target) sessionStorage.setItem(SESSION_KEY, target);
    else sessionStorage.removeItem(SESSION_KEY);
  } catch {
    // sessionStorage unavailable — they land on the default page after auth instead
  }
}

/** `path` with the remembered return target carried along (for moving between /login and /signup). */
export function withReturnTo(path: string, target: string | null = read()): string {
  return target ? `${path}?${PARAM}=${encodeURIComponent(target)}` : path;
}

/** Read and forget the remembered target. */
export function consumeReturnTo(): string | null {
  const target = read();
  try {
    sessionStorage.removeItem(SESSION_KEY);
  } catch {
    // nothing to clear
  }
  return target;
}

/** After a successful login/signup: go to the remembered target, or `fallback`. */
export function goAfterAuth(navigate: (path: string) => void, fallback: string) {
  const target = consumeReturnTo() ?? fallback;
  if (target.startsWith('/')) navigate(target);
  else window.location.assign(target);
}
