// Who is making this request? The payments service holds no passwords and no login secrets: it
// forwards the browser's login cookie to the api's GET /api/users/me and believes the answer.
// Logins, roles and permissions are owned by the api (packages/api); we only read them.
import type { NextFunction, Request, Response } from "express";
import { FindUserResponse } from "shared";
import { HttpError } from "./httpError.ts";

export interface Identity {
  id: string;
  email: string;
  firstName: string;
  lastName: string;
  /** Product codes the account has access to, e.g. ['cloud']. */
  products: string[];
  /** Permission codes from the account's roles, e.g. ['payments.refunds.view']. */
  permissions: string[];
}

/** Resolves a request to an account, or null if not logged in. Swappable in tests. */
export type Identify = (req: Request) => Promise<Identity | null>;

export function identifyViaApi(apiUrl: string): Identify {
  return async (req) => {
    const cookie = req.headers.cookie;
    if (!cookie) return null;
    const res = await fetch(`${apiUrl}/api/users/me`, { headers: { cookie } });
    if (res.status === 401) {
      // Pass "your 15-minute access token expired" through, so the page can refresh and retry.
      const body = (await res.json().catch(() => ({}))) as { code?: string };
      if (body.code === "TOKEN_EXPIRED") throw new HttpError(401, "TOKEN_EXPIRED", "Session expired");
      return null;
    }
    if (res.status === 404) return null; // the account was deleted while its login cookie was still valid
    if (!res.ok) throw new Error(`api /users/me answered ${res.status}`);
    const me = FindUserResponse.parse(await res.json());
    if (!me.id) throw new Error("api /users/me returned no id");
    return { id: me.id, email: me.email, firstName: me.firstName, lastName: me.lastName, products: me.products, permissions: me.permissions };
  };
}

/** Route guard: 401 unless logged in. The account is then at res.locals.user. */
export function requireUser(identify: Identify) {
  return async (req: Request, res: Response, next: NextFunction) => {
    try {
      const user = await identify(req);
      if (!user) throw new HttpError(401, "NOT_SIGNED_IN", "Please log in.");
      res.locals.user = user;
      next();
    } catch (error) {
      next(error);
    }
  };
}

/**
 * Route guard: 403 unless the logged-in account has this permission. Must come after requireUser.
 * This server-side check is what protects the action; hiding buttons in the UI is only cosmetic.
 */
export function requirePermission(code: string) {
  return (_req: Request, res: Response, next: NextFunction) => {
    const user = res.locals.user as Identity | undefined;
    if (!user?.permissions.includes(code)) {
      next(new HttpError(403, "FORBIDDEN", "You don't have permission to do that."));
      return;
    }
    next();
  };
}
