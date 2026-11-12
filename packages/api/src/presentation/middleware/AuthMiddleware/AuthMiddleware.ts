import type { Request, Response, NextFunction } from "express";
import type { DecodedToken } from "@/services/AuthService/AuthService";
import { Container } from "@/presentation/containers";
import { checkStoredLicense } from "@/licenses/licenseFile";
import { ACCESS_COOKIE } from "@/presentation/authCookies";

export interface AuthenticatedRequest extends Request {
  user?: DecodedToken;
}

// Electron ships with no JWT at all — just a locally-stored license file. Gates routes only
// the desktop client ever calls.
export async function licenseMiddleware(
  _req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  const valid = await checkStoredLicense();
  if (!valid) {
    res.status(401).json({ error: "No valid license" });
    return;
  }
  next();
}

// The access token arrives in the httpOnly cookie (browsers — see presentation/authCookies.ts) or,
// for non-browser callers, an "Authorization: Bearer <token>" header.
function accessTokenFrom(req: AuthenticatedRequest): string | null {
  const fromCookie = req.cookies?.[ACCESS_COOKIE];
  if (typeof fromCookie === "string" && fromCookie) return fromCookie;
  const authHeader = req.headers.authorization;
  return authHeader?.startsWith("Bearer ") ? authHeader.substring(7) : null;
}

async function verifyAccessToken(req: AuthenticatedRequest): Promise<boolean> {
  const token = accessTokenFrom(req);
  if (!token) return false;

  try {
    req.user = await Container.auth.authService.verifyAccessToken(token);
    return true;
  } catch {
    return false;
  }
}

// Web app auth — verifies the access token (cookie or Bearer) and attaches the decoded user. Gates routes
// only the web app ever calls (account/session management — no desktop equivalent).
export async function jwtMiddleware(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  if (!accessTokenFrom(req)) {
    res.status(401).json({ error: "No token provided" });
    return;
  }

  if (await verifyAccessToken(req)) {
    next();
    return;
  }

  res.status(401).json({ error: "Token expired or invalid", code: "TOKEN_EXPIRED" });
}

// Campaign generation is reachable from both the Electron desktop client (license file, no
// token) and the browser-based cloud client (JWT, no license file) — either proves the caller
// is entitled to generate, so accept whichever is present instead of requiring both.
export async function licenseOrJwtMiddleware(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  if (await checkStoredLicense()) {
    next();
    return;
  }

  if (await verifyAccessToken(req)) {
    next();
    return;
  }

  res.status(401).json({ error: "No valid license or access token" });
}
