import bcrypt from "bcrypt";
import type { CommandHandler } from "@commands/CommandHandler";
import type { ResetPasswordCommand } from "./ResetPasswordCommand";
import type { IUserRepository } from "@repositories/UserRepository/UserRepository";
import type { IPasswordResetTokenRepository } from "@repositories/PasswordResetTokenRepository/PasswordResetTokenRepository";
import type { IRefreshTokenRepository } from "@repositories/RefreshTokenRepository/RefreshTokenRepository";
import { hashResetToken } from "@commands/Auth/RequestPasswordResetCommand/RequestPasswordResetCommandHandler";

const PASSWORD_HASH_ROUNDS = 10;
export const MIN_PASSWORD_LENGTH = 8;

export class ResetPasswordCommandHandler implements CommandHandler<ResetPasswordCommand, void> {
  constructor(
    private readonly userRepository: Pick<IUserRepository, "update">,
    private readonly tokenRepository: IPasswordResetTokenRepository,
    private readonly refreshTokenRepository: Pick<IRefreshTokenRepository, "revokeAllForUser">,
    private readonly options: { now?: () => Date } = {},
  ) { }

  async handle(command: ResetPasswordCommand): Promise<void> {
    // Checked before the token is touched, so a too-short attempt doesn't burn the link.
    if (command.newPassword.length < MIN_PASSWORD_LENGTH) throw new Error("WEAK_PASSWORD");

    const record = await this.tokenRepository.findByHash(hashResetToken(command.token));
    const now = this.options.now?.() ?? new Date();
    if (!record || record.usedAt || new Date(record.expiresAt).getTime() <= now.getTime()) {
      throw new Error("INVALID_RESET_TOKEN");
    }
    if (!(await this.tokenRepository.markUsed(record.id))) throw new Error("INVALID_RESET_TOKEN");

    await this.userRepository.update({
      id: record.userId,
      data: { password: await bcrypt.hash(command.newPassword, PASSWORD_HASH_ROUNDS) },
    });
    await this.refreshTokenRepository.revokeAllForUser(record.userId);
  }
}
