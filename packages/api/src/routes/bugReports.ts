import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import z from 'zod';
import { BugReportInput } from 'shared';
import { jwtMiddleware, type AuthenticatedRequest } from '@/presentation/middleware/AuthMiddleware/AuthMiddleware.ts';
import { getMediaStore } from '@/storage/index.ts';
import { insertBugReport, type StoredAttachment } from '@/bugReports/repository.ts';
import { logError } from '@/logger.ts';

export const bugReportsRouter = Router();

/** Keeps a user-supplied file name safe as part of a storage key: no path separators, no traversal. */
export function safeFileName(name: string): string {
  return name.replace(/[^a-zA-Z0-9._-]/g, '_').replace(/^\.+/, '').slice(0, 100) || 'file';
}

// Web "Report a bug" page. Files arrive base64 in the JSON body (2 × 5 MB fits the 15mb body limit in
// state.ts), are written to the media store first, then the rows go in one transaction.
bugReportsRouter.post('/', jwtMiddleware, async (req: AuthenticatedRequest, res) => {
  const parsed = BugReportInput.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ message: 'Some fields need fixing', errors: z.flattenError(parsed.error).fieldErrors });
    return;
  }
  const { attachments, ...report } = parsed.data;
  const id = randomUUID();
  const media = getMediaStore();
  const stored: StoredAttachment[] = [];
  try {
    for (const [i, a] of attachments.entries()) {
      const data = Buffer.from(a.base64, 'base64');
      const storageKey = `bug-reports/${id}/${i}-${safeFileName(a.fileName)}`;
      await media.put(storageKey, data);
      stored.push({ storageKey, fileName: a.fileName, contentType: a.contentType, sizeBytes: data.length });
    }
    await insertBugReport({ id, userId: req.user!.sub, userAgent: req.get('user-agent')?.slice(0, 500) ?? null, ...report }, stored);
    res.status(201).json({ id });
  } catch (err) {
    logError('routes/bugReports:create', err);
    // No row points at these files now — don't leave them orphaned.
    await media.deletePrefix(`bug-reports/${id}/`).catch(e => logError('routes/bugReports:cleanup', e));
    res.status(500).json({ message: "Couldn't save your report, please try again" });
  }
});
