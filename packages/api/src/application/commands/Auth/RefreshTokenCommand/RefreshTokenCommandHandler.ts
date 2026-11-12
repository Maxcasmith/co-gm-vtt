import type { CommandHandler } from "@commands/CommandHandler";
import type { RefreshTokenCommand } from "./RefreshTokenCommand";
import type { IRefreshTokenRepository } from "@repositories/RefreshTokenRepository/RefreshTokenRepository";
import type { IUserRepository } from "@repositories/UserRepository/UserRepository";
import type { IAuthService } from "@/services/AuthService/AuthService";
import {
  REFRESH_TOKEN_EXPIRE_DAYS,
  REFRESH_TOKEN_EXPIRE_TIME_IN_SECONDS,
} from "@/services/AuthService/AuthService";
import { addSeconds, isAfter, type AuthTokenResponse } from "shared";
import type z from "zod";

/**
 * How long after a rotation the previous refresh token is still accepted. A page that starts a
 * refresh and is navigated away before the reply lands never stores the new cookie, and sends the
 * old token next time — that's a lost response, not theft. Within this window it gets the same
 * successor again (nothing new is minted, the chain doesn't fork). After it, reuse still means
 * theft and revokes every session in the chain.
 */
export const REFRESH_REUSE_GRACE_SECONDS = 30;

export class RefreshTokenCommandHandler implements CommandHandler<
  RefreshTokenCommand,
  z.infer<typeof AuthTokenResponse>
> {
  constructor(
    private readonly refreshTokenRepository: IRefreshTokenRepository,
    private readonly userRepository: IUserRepository,
    private readonly authService: IAuthService,
  ) { }

  async handle(
    command: RefreshTokenCommand,
  ): Promise<z.infer<typeof AuthTokenResponse>> {
    const storedToken = await this.refreshTokenRepository.findByToken(
      command.refreshToken,
    );

    if (!storedToken) {
      throw new Error("INVALID_REFRESH_TOKEN");
    }

    if (storedToken.inactive) {
      const graceSuccessor = await this.successorWithinGrace(storedToken.id!, storedToken.updatedAt);
      if (graceSuccessor) return this.reissue(graceSuccessor);
      await this.refreshTokenRepository.revokeTokenChain(storedToken.id!);
      throw new Error("TOKEN_REUSE_DETECTED");
    }

    if (new Date() > storedToken.expiresAt) {
      throw new Error("REFRESH_TOKEN_EXPIRED");
    }

    const user = await this.userRepository.findById(storedToken.userId);

    if (!user) {
      throw new Error("User not found");
    }

    const newAccessToken = this.authService.generateAccessToken(user);
    const newRefreshToken = this.authService.generateRefreshToken();

    const expiresAt = new Date();
    expiresAt.setDate(expiresAt.getDate() + REFRESH_TOKEN_EXPIRE_DAYS);

    try {
      await this.refreshTokenRepository.update({
        id: storedToken.id!,
        data: {
          inactive: true,
          updatedAt: new Date(),
        },
      });

      await this.refreshTokenRepository.create({
        userId: storedToken.userId,
        refreshToken: newRefreshToken,
        predecessorId: storedToken.id!,
        expiresAt,
        inactive: false,
      });
    } catch (err) {
      // storedToken.id can vanish between the read above and these writes if another
      // request revokes this exact chain mid-refresh (e.g. Settings > Delete on the
      // session currently being used) — that's a legitimate race, not a server error,
      // so it should resolve to "log in again" rather than an unhandled 500.
      const code = (err as { code?: string }).code;
      const message = (err as Error).message ?? "";
      if (code === "ER_NO_REFERENCED_ROW_2" || message.includes("not found")) {
        throw new Error("INVALID_REFRESH_TOKEN");
      }
      throw err;
    }

    return {
      access_token: newAccessToken,
      refresh_token: newRefreshToken,
      token_type: "Bearer",
      expires_in: REFRESH_TOKEN_EXPIRE_TIME_IN_SECONDS,
    };
  }

  /**
   * The successor of a token rotated less than REFRESH_REUSE_GRACE_SECONDS ago — but only while that
   * successor is still unused and unrevoked. If it's been used (the chain moved on) or revoked
   * (logout / delete session removes the whole chain), there is no grace: it's treated as reuse.
   */
  private async successorWithinGrace(tokenId: string, rotatedAt: Date | undefined) {
    if (!rotatedAt || isAfter(new Date(), addSeconds(rotatedAt, REFRESH_REUSE_GRACE_SECONDS))) return null;
    return this.refreshTokenRepository.findActiveSuccessor(tokenId);
  }

  /** Re-send the reply the client lost: the existing successor refresh token + a fresh access token. */
  private async reissue(successor: { userId: string; refreshToken: string }): Promise<z.infer<typeof AuthTokenResponse>> {
    const user = await this.userRepository.findById(successor.userId);
    if (!user) throw new Error("User not found");
    return {
      access_token: this.authService.generateAccessToken(user),
      refresh_token: successor.refreshToken,
      token_type: "Bearer",
      expires_in: REFRESH_TOKEN_EXPIRE_TIME_IN_SECONDS,
    };
  }
}
