import type { IAPIClient } from "../../client";
import { BugReportCreatedResponse, type BugReportInput } from "shared";

export class BugReportService {
  private readonly client: IAPIClient;

  constructor(client: IAPIClient) {
    this.client = client;
  }

  /** POST /api/bug-reports — returns the new report's id. */
  async create(report: BugReportInput) {
    const res = await this.client.post("bug-reports", report);
    return BugReportCreatedResponse.parse(res).id;
  }
}
