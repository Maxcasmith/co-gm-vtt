// Role management: staff with `roles.manage` grant and revoke roles on accounts. Roles and their
// permissions themselves are fixed in the seeds (db/seed/*_seed_roles.sql, *_seed_role_permissions.sql).
// Permission changes take effect on the account's very next request (they're read per request).
import * as db from "./db.ts";
import type { Identity } from "./identity.ts";
import { HttpError, assertRule } from "./httpError.ts";
import type { Deps } from "./purchases.ts";
import { checkRoleChange, SUPERADMIN_ROLE } from "./rules.ts";

export async function changeRole(
  deps: Pick<Deps, "pool">,
  actor: Identity,
  targetId: string,
  body: { action?: unknown; roleCode?: unknown },
): Promise<db.Account> {
  const roleCode = typeof body.roleCode === "string" ? body.roleCode : "";

  await db.withTransaction(deps.pool, async (conn) => {
    const target = await db.getAccount(conn, targetId);
    if (!target) throw new HttpError(404, "not_found", "Account not found.");
    const role = (await db.listRoles(conn)).find(r => r.code === roleCode);

    assertRule(checkRoleChange({
      action: body.action,
      roleExists: role !== undefined,
      roleCode,
      actorId: actor.id,
      targetId,
      targetHasRole: target.roles.includes(roleCode),
      superadminCount: await db.countRoleHoldersLocked(conn, SUPERADMIN_ROLE),
    }));

    if (body.action === "grant") await db.grantRole(conn, targetId, role!.id); // role! — checkRoleChange rejected a missing role
    else await db.revokeRole(conn, targetId, role!.id);
  });

  return (await db.getAccount(deps.pool, targetId))!; // exists: checked inside the transaction above
}
