import type z from "zod";
import type { IAPIClient } from "../../client";
import {
  AuthSignedInResponse,
  FindUserResponse,
  GetSessionsResponse,
  type AuthSSOGoogleRequest,
  type AuthSignupRequest,
  type AuthLoginRequest,
  type ForgotPasswordRequest,
  type ResetPasswordRequest,
} from "shared";
import { writeUserSession, clearUserSession } from "../../userSession";

// Login tokens live in httpOnly cookies set by the api — this code never sees them. After any
// sign-in/out we only drop the cached /users/me copy, since the account may have changed.
export class AuthService {
  private readonly client: IAPIClient;
  // One refresh at a time: refresh tokens rotate, and the api treats a second use of the old one as
  // theft (revoking every session). Requests that expire together all wait on the same refresh.
  private refreshing: Promise<z.infer<typeof AuthSignedInResponse>> | null = null;

  constructor(client: IAPIClient) {
    this.client = client;
  }

  async ssoGoogle(payload: z.infer<typeof AuthSSOGoogleRequest>) {
    const endpoint = "auth/google/signin";
    const res = await this.client.post(endpoint, payload);

    const data = AuthSignedInResponse.parse(res);
    clearUserSession();

    return data;
  }

  async signup(payload: z.infer<typeof AuthSignupRequest>) {
    const endpoint = "auth/signup";
    const res = await this.client.post(endpoint, payload);

    const data = AuthSignedInResponse.parse(res);
    clearUserSession();

    return data;
  }

  async login(payload: z.infer<typeof AuthLoginRequest>) {
    const endpoint = "auth/login";
    const res = await this.client.post(endpoint, payload);

    const data = AuthSignedInResponse.parse(res);
    clearUserSession();

    return data;
  }

  refreshToken() {
    // The refresh token travels in its own httpOnly cookie; same account, so the cached user stays valid.
    this.refreshing ??= this.client.post("auth/refresh", {})
      .then(res => AuthSignedInResponse.parse(res))
      .finally(() => { this.refreshing = null; });
    return this.refreshing;
  }

  async me() {
    const endpoint = "users/me";
    const res = await this.client.get(endpoint);

    const data = FindUserResponse.parse(res);
    writeUserSession(data);
    return data;
  }

  async sessions() {
    const endpoint = "auth/sessions";
    const res = await this.client.get(endpoint);

    return GetSessionsResponse.parse(res).sessions;
  }

  async revokeSession(sessionId: string) {
    const endpoint = `auth/sessions/${sessionId}/revoke`;
    await this.client.post(endpoint, {});
  }

  // Always resolves the same way whether or not the email has an account (the api never says).
  async forgotPassword(payload: z.infer<typeof ForgotPasswordRequest>) {
    await this.client.post("auth/forgot-password", payload);
  }

  async resetPassword(payload: z.infer<typeof ResetPasswordRequest>) {
    await this.client.post("auth/reset-password", payload);
  }

  // Server-side logout: revokes this browser's session and clears the cookies.
  async logout() {
    try {
      await this.client.post("auth/logout", {});
    } finally {
      this.forgetSession();
    }
  }

  // Local-only: forget the cached user (used when a refresh fails — the api already cleared the cookies).
  forgetSession() {
    clearUserSession();
  }
}
