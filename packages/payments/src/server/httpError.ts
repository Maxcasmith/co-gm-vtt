import type { RuleResult } from "./rules.ts";

/** An error meant for the customer: an HTTP status, a machine code, and a readable message. */
export class HttpError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) {
    super(message);
  }
}

/** Turn a failed rule into a 4xx the page can show. 409 for "conflicts with the current state". */
export function assertRule<R extends RuleResult>(result: R): asserts result is Extract<R, { ok: true }> {
  if (result.ok) return;
  const conflict = ["already_owned", "already_requested", "already_refunded", "already_decided", "already_scheduled", "code_taken", "change_closed"].includes(result.code);
  const status = result.code === "not_found" || result.code === "unknown_product" ? 404 : conflict ? 409 : 400;
  throw new HttpError(status, result.code, result.message);
}
