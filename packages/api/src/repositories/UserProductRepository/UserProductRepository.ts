import { getDatabase } from "@/services/Database/Database";

export interface IUserProductRepository {
  findCodesByUserId(userId: string): Promise<string[]>;
}

// Deliberately not the full Repository<T> shape — user_product is a pure
// join row keyed on (userId, productId), not a single-id entity.
// Rows are written only by the payments service (grant on purchase, revoke on refund).
export class UserProductRepository implements IUserProductRepository {
  async findCodesByUserId(userId: string): Promise<string[]> {
    const db = getDatabase();
    const [rows] = await db.execute(
      "SELECT p.code AS code FROM user_product up JOIN products p ON p.id = up.productId WHERE up.userId = ?",
      [userId],
    );
    return (rows as { code: string }[]).map(r => r.code);
  }
}
