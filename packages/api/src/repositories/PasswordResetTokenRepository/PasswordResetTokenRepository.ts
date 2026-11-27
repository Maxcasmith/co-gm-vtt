import { randomUUID } from "crypto";
import { getDatabase } from "@/services/Database/Database";

export interface PasswordResetToken {
  id: string;
  userId: string;
  tokenHash: string;
  expiresAt: Date;
  usedAt: Date | null;
}

export interface IPasswordResetTokenRepository {
  create(row: { userId: string; tokenHash: string; expiresAt: Date }): Promise<void>;
  findByHash(tokenHash: string): Promise<PasswordResetToken | null>;
  /** Spends the token. False when it was already spent — two resets racing on one link get one winner. */
  markUsed(id: string): Promise<boolean>;
  /** Spends every unused token the user holds. */
  invalidateForUser(userId: string): Promise<void>;
}

export class PasswordResetTokenRepository implements IPasswordResetTokenRepository {
  async create(row: { userId: string; tokenHash: string; expiresAt: Date }): Promise<void> {
    await getDatabase().execute(
      "INSERT INTO password_reset_tokens (id, userId, tokenHash, expiresAt) VALUES (?, ?, ?, ?)",
      [randomUUID(), row.userId, row.tokenHash, row.expiresAt],
    );
  }

  async findByHash(tokenHash: string): Promise<PasswordResetToken | null> {
    const [rows] = await getDatabase().execute(
      "SELECT id, userId, tokenHash, expiresAt, usedAt FROM password_reset_tokens WHERE tokenHash = ?",
      [tokenHash],
    );
    return (rows as PasswordResetToken[])[0] ?? null;
  }

  async markUsed(id: string): Promise<boolean> {
    const [result] = await getDatabase().execute(
      "UPDATE password_reset_tokens SET usedAt = CURRENT_TIMESTAMP WHERE id = ? AND usedAt IS NULL",
      [id],
    );
    return (result as { affectedRows: number }).affectedRows === 1;
  }

  async invalidateForUser(userId: string): Promise<void> {
    await getDatabase().execute(
      "UPDATE password_reset_tokens SET usedAt = CURRENT_TIMESTAMP WHERE userId = ? AND usedAt IS NULL",
      [userId],
    );
  }
}
