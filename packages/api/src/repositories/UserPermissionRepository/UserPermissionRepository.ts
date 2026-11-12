import { getDatabase } from "@/services/Database/Database";

// Permission codes an account holds through its roles (user_roles -> role_permissions -> permissions).
// DISTINCT: two roles granting the same permission count once.
export class UserPermissionRepository {
  async findCodesByUserId(userId: string): Promise<string[]> {
    const [rows] = await getDatabase().execute(
      `SELECT DISTINCT p.code AS code
       FROM user_roles ur
       JOIN role_permissions rp ON rp.role_id = ur.role_id
       JOIN permissions p ON p.id = rp.permission_id
       WHERE ur.user_id = ?`,
      [userId],
    );
    return (rows as { code: string }[]).map(r => r.code);
  }
}
