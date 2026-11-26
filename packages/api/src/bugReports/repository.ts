import { randomUUID } from 'node:crypto';
import type { BugReport } from 'shared';
import { pool } from '@/licenses/db.ts';

export interface StoredAttachment {
  storageKey: string;
  fileName: string;
  contentType: string;
  sizeBytes: number;
}

/** Inserts the report and its attachment rows in one transaction — a report never lands half-written. */
export async function insertBugReport(
  report: { id: string; userId: string; userAgent: string | null } & Omit<BugReport, 'attachments'>,
  attachments: StoredAttachment[],
): Promise<void> {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    await conn.query(
      `INSERT INTO bug_reports (id, user_id, type, summary, description, steps, frequency, category, play_mode, edition,
         app_version, ai_model, campaign_name, importance, user_agent)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [report.id, report.userId, report.type, report.summary, report.description, report.steps, report.frequency,
        report.category, report.playMode, report.edition, report.appVersion, report.aiModel, report.campaignName,
        report.importance, report.userAgent],
    );
    for (const a of attachments) {
      await conn.query(
        'INSERT INTO bug_report_attachments (id, bug_report_id, storage_key, file_name, content_type, size_bytes) VALUES (?, ?, ?, ?, ?, ?)',
        [randomUUID(), report.id, a.storageKey, a.fileName, a.contentType, a.sizeBytes],
      );
    }
    await conn.commit();
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}
