import type { FormDataValue } from "../helpers/apiTypes";
import { AuthService } from "./services/authService/authService";
import { OnboardingService } from "./services/onboardingService/onboardingService";
import { LicenseService } from "./services/licenseService/licenseService";
import { ProductService } from "./services/productService/productService";
import { PaymentsService } from "./services/paymentsService/paymentsService";
import { BugReportService } from "./services/bugReportService/bugReportService";

interface APIClientProps {
  base: string;
}

export interface IAPIClient {
  get(endpoint: string): Promise<Response>;
  post(endpoint: string, body: object): Promise<Response>;
}

interface ApiError {
  code?: string;
  message: string;
  status: number;
}

class APIClient implements IAPIClient {
  private readonly _base: string;

  private _auth!: AuthService;
  private _onboarding!: OnboardingService;
  private _licenses!: LicenseService;
  private _products!: ProductService;
  private _payments!: PaymentsService;
  private _bugReports!: BugReportService;

  constructor(props: APIClientProps) {
    this._base = props.base;
  }

  get auth() {
    if (!this._auth) this._auth = new AuthService(this);
    return this._auth;
  }

  get onboarding() {
    if (!this._onboarding) this._onboarding = new OnboardingService(this);
    return this._onboarding;
  }

  get licenses() {
    if (!this._licenses) this._licenses = new LicenseService(this);
    return this._licenses;
  }

  get products() {
    if (!this._products) this._products = new ProductService(this);
    return this._products;
  }

  // Billing + staff data, served by the payments service (see PaymentsService).
  get payments() {
    if (!this._payments) this._payments = new PaymentsService(this.auth);
    return this._payments;
  }

  get bugReports() {
    if (!this._bugReports) this._bugReports = new BugReportService(this);
    return this._bugReports;
  }

  private async handleTokenExpired<T>(
    err: ApiError,
    retry: () => Promise<T>,
  ): Promise<T> {
    if (err?.code !== "TOKEN_EXPIRED") {
      throw err;
    }

    try {
      await this.auth.refreshToken();
      return await retry();
    } catch (refreshError) {
      this.auth.forgetSession();
      throw refreshError;
    }
  }

  async get(endpoint: string) {
    const execute = async () => {
      // credentials: "include" sends the httpOnly login cookies to the api (a different port/subdomain).
      const res = await fetch(`${this._base}/api/` + endpoint, { credentials: "include" });

      if (!res.ok) {
        const errorBody = await res.json().catch(() => ({}));
        throw {
          code: errorBody.code,
          message: errorBody.message ?? "request failed",
          status: res.status,
        };
      }

      return res.json();
    };

    try {
      return await execute();
    } catch (err) {
      return await this.handleTokenExpired(err as ApiError, execute);
    }
  }

  async post(endpoint: string, body: Record<string, FormDataValue>) {
    const execute = async () => {
      const res = await fetch(`${this._base}/api/` + endpoint, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });

      if (!res.ok) {
        const errorBody = await res.json().catch(() => ({}));
        throw {
          code: errorBody.code,
          message: errorBody.message ?? "request failed",
          status: res.status,
        };
      }

      return res.json();
    };

    try {
      return await execute();
    } catch (err) {
      return await this.handleTokenExpired(err as ApiError, execute);
    }
  }
}

const api = new APIClient({
  base: import.meta.env.VITE_API_URL ?? "",
});

export default api;
