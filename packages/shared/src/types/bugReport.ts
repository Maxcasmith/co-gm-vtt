import z from "zod";

// POST /api/bug-reports — the web "Report a bug" form. Enum values mirror the bug_reports table
// (db/up/20261126155825_create_bug_reports_table.sql) — change both together.

export const BUG_REPORT_TYPES = ["bug", "suggestion"] as const;
export const BUG_REPORT_FREQUENCIES = ["always", "sometimes", "once"] as const;
export const BUG_REPORT_CATEGORIES = [
  "character_creation", "exploration", "combat", "rules", "spells_features", "items_loot", "dungeons",
  "npcs_dialogue", "downtime_calendar", "ui_menus", "ai_providers", "account_billing", "performance_crash", "other",
] as const;
export const BUG_REPORT_PLAY_MODES = ["solo", "multiplayer"] as const;
export const BUG_REPORT_EDITIONS = ["cloud", "desktop"] as const;
export const BUG_REPORT_IMPORTANCES = ["high", "medium", "low"] as const;

export const BUG_REPORT_MAX_ATTACHMENTS = 2;
export const BUG_REPORT_MAX_ATTACHMENT_BYTES = 5 * 1024 * 1024;
// Screenshots, short videos, logs, campaign exports.
export const BUG_REPORT_ATTACHMENT_TYPES = [
  "image/png", "image/jpeg", "image/webp", "video/mp4", "video/webm",
  "text/plain", "application/json", "application/zip", "application/x-zip-compressed",
] as const;

/** Decoded byte length of a base64 string (no data: prefix). */
export function base64Bytes(base64: string): number {
  const padding = base64.endsWith("==") ? 2 : base64.endsWith("=") ? 1 : 0;
  return Math.floor((base64.length * 3) / 4) - padding;
}

export const BugReportAttachmentInput = z.object({
  fileName: z.string().trim().min(1).max(255),
  contentType: z.enum(BUG_REPORT_ATTACHMENT_TYPES, { message: "That file type isn't supported" }),
  base64: z.base64().refine(b => base64Bytes(b) <= BUG_REPORT_MAX_ATTACHMENT_BYTES, { message: "Each file must be 5 MB or smaller" }),
});
export type BugReportAttachmentInput = z.infer<typeof BugReportAttachmentInput>;

const optionalText = (max: number) => z.string().trim().max(max).optional().transform(v => v || null);

export const BugReportInput = z.object({
  type: z.enum(BUG_REPORT_TYPES),
  summary: z.string().trim().min(1, "Add a short summary").max(200),
  description: z.string().trim().min(1, "Describe what happened").max(5000),
  steps: optionalText(5000),
  frequency: z.enum(BUG_REPORT_FREQUENCIES),
  category: z.enum(BUG_REPORT_CATEGORIES),
  playMode: z.enum(BUG_REPORT_PLAY_MODES),
  edition: z.enum(BUG_REPORT_EDITIONS),
  appVersion: z.string().trim().min(1, "Add the app version").max(40),
  aiModel: optionalText(200),
  campaignName: optionalText(200),
  importance: z.enum(BUG_REPORT_IMPORTANCES).nullable().optional().transform(v => v ?? null),
  attachments: z.array(BugReportAttachmentInput).max(BUG_REPORT_MAX_ATTACHMENTS, "Attach at most 2 files").default([]),
}).refine(r => r.type !== "bug" || r.steps, { path: ["steps"], message: "Say what you did just before the bug" });
export type BugReportInput = z.input<typeof BugReportInput>;
export type BugReport = z.output<typeof BugReportInput>;

export const BugReportCreatedResponse = z.object({ id: z.string() });
