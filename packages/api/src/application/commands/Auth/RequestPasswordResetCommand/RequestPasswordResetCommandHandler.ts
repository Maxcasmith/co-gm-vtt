import { createHash, randomBytes } from "crypto";
import type { CommandHandler } from "@commands/CommandHandler";
import type { RequestPasswordResetCommand } from "./RequestPasswordResetCommand";
import type { IUserRepository } from "@repositories/UserRepository/UserRepository";
import type { IPasswordResetTokenRepository } from "@repositories/PasswordResetTokenRepository/PasswordResetTokenRepository";
import type { IEmailSender } from "@/services/EmailService/EmailService";

export interface RequestPasswordResetOptions {
  ttlMinutes: number;
  /** Origin of the web app that serves /reset-password. */
  webUrl: string;
  now?: () => Date;
}

export const hashResetToken = (token: string): string => createHash("sha256").update(token).digest("hex");

// Unknown addresses return quietly, exactly like known ones: the caller must not learn which emails have accounts.
export class RequestPasswordResetCommandHandler implements CommandHandler<RequestPasswordResetCommand, void> {
  constructor(
    private readonly userRepository: Pick<IUserRepository, "findByEmail">,
    private readonly tokenRepository: IPasswordResetTokenRepository,
    private readonly emailSender: IEmailSender,
    private readonly options: RequestPasswordResetOptions,
  ) { }

  async handle(command: RequestPasswordResetCommand): Promise<void> {
    const user = await this.userRepository.findByEmail(command.email.trim());
    if (!user?.id) return;

    const token = randomBytes(32).toString("base64url");
    const now = this.options.now?.() ?? new Date();
    await this.tokenRepository.invalidateForUser(user.id);
    await this.tokenRepository.create({
      userId: user.id,
      tokenHash: hashResetToken(token),
      expiresAt: new Date(now.getTime() + this.options.ttlMinutes * 60_000),
    });

    const link = `${this.options.webUrl}/reset-password?token=${token}`;
    const expiry = `The link works once and expires in ${this.options.ttlMinutes} minutes. If you did not ask for this, ignore this email.`;
    await this.emailSender.send({
      to: user.email,
      subject: "Reset your password",
      text: `Someone asked to reset the password for this account. To choose a new one, open:\n\n${link}\n\n${expiry}`,
      html: `<p>Someone asked to reset the password for this account.</p><p><a href="${link}">Reset password</a></p><p>${expiry}</p>`,
    });
  }
}
