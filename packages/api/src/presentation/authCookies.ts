import type { CookieOptions, NextFunction, Request, Response } from "express";
import type cors from "cors";
import { REFRESH_TOKEN_EXPIRE_DAYS } from "@/services/AuthService/AuthService";

// Login lives in httpOnly cookies, not localStorage: page JavaScript can't read them (an XSS bug
// can't steal a session), and with COOKIE_DOMAIN=.domain.com every subdomain — the web site and
// payments.domain.com — sees the same login.
//
//   access_token   httpOnly. The token inside expires after 15 min (checked server-side via its
//                  `exp`), but the cookie is kept as long as the refresh token: if the browser
//                  dropped it at 15 min, the api would see "no token" instead of "expired", and
//                  pages would show "logged out" instead of quietly refreshing.
//   refresh_token  httpOnly, 7 days, only sent to /api/auth (so only refresh/logout ever see it).
//   signed_in=1    readable by page JS. Holds no secret — it only lets pages show "logged in"
//                  UI without a round trip. The server never trusts it.

export const ACCESS_COOKIE = "access_token";
export const REFRESH_COOKIE = "refresh_token";
export const SIGNED_IN_COOKIE = "signed_in";

const REFRESH_MAX_AGE_MS = REFRESH_TOKEN_EXPIRE_DAYS * 24 * 60 * 60 * 1000;

function baseOptions(): CookieOptions {
  return {
    // Unset on localhost: the cookie then belongs to that host, and cookies ignore ports, so
    // localhost:5174 (web), :5175 (payments) and :3001 (api) still share it in dev.
    domain: process.env.COOKIE_DOMAIN || undefined,
    // Lax: the browser won't attach these cookies to requests started by other websites, which is
    // what stops cross-site request forgery. Subdomains of our own domain are the same "site".
    sameSite: "lax",
    // Secure (https only) in production. Off in dev because the game is played over plain http on LAN.
    secure: process.env.NODE_ENV === "production",
    path: "/",
  };
}

export function setAuthCookies(res: Response, tokens: { access_token: string; refresh_token: string }): void {
  res.cookie(ACCESS_COOKIE, tokens.access_token, { ...baseOptions(), httpOnly: true, maxAge: REFRESH_MAX_AGE_MS });
  res.cookie(REFRESH_COOKIE, tokens.refresh_token, {
    ...baseOptions(), httpOnly: true, maxAge: REFRESH_MAX_AGE_MS, path: "/api/auth",
  });
  res.cookie(SIGNED_IN_COOKIE, "1", { ...baseOptions(), httpOnly: false, maxAge: REFRESH_MAX_AGE_MS });
}

export function clearAuthCookies(res: Response): void {
  res.clearCookie(ACCESS_COOKIE, baseOptions());
  res.clearCookie(REFRESH_COOKIE, { ...baseOptions(), path: "/api/auth" });
  res.clearCookie(SIGNED_IN_COOKIE, baseOptions());
}

// Browser origins allowed to make logged-in (cookie-carrying) requests: the play client (game owner checks,
// gameOwner.ts), the web site and payments.
// Comma-separated in AUTH_ORIGINS, e.g. "https://domain.com,https://payments.domain.com".
export function authOrigins(): string[] {
  const raw = process.env.AUTH_ORIGINS ?? "http://localhost:5173,http://localhost:5174,http://localhost:5175";
  return raw.split(",").map(o => o.trim()).filter(Boolean);
}

// CORS per request: our own sites get credentialed CORS (the browser may send cookies and read
// the reply); every other origin keeps the open, cookie-less CORS the api always had (the play
// client, Electron, LAN hosts). Also the socket server's (state.ts), whose requests are plain
// IncomingMessages: read the header off `headers`, not Express's `req.header()`.
export const corsOptions: cors.CorsOptionsDelegate = (req, callback) => {
  const origin = req.headers.origin;
  if (origin && authOrigins().includes(origin)) callback(null, { origin, credentials: true });
  else callback(null, { origin: "*" });
};

// Second CSRF guard on top of SameSite=Lax: a state-changing request that carries our login cookie
// must come from one of our own origins. Lax already blocks other websites; this also blocks a
// compromised or unrelated subdomain. Requests without our cookie (Bearer, license, public) pass.
export function cookieOriginGuard(req: Request, res: Response, next: NextFunction): void {
  const safeMethod = ["GET", "HEAD", "OPTIONS"].includes(req.method);
  const hasAuthCookie = Boolean(req.cookies?.[ACCESS_COOKIE] || req.cookies?.[REFRESH_COOKIE]);
  const origin = req.header("Origin");
  if (safeMethod || !hasAuthCookie || !origin || authOrigins().includes(origin)) {
    next();
    return;
  }
  res.status(403).json({ error: "Origin not allowed" });
}
