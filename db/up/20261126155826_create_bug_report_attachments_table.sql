-- Files attached to a bug report (screenshots, videos, logs, campaign exports). The bytes live in the
-- media store (local disk or S3, STORAGE_MEDIA_BACKEND) under storage_key; this row is the index.
-- Limits (2 files, 5 MB each, allowlisted types) are enforced in the API.
CREATE TABLE bug_report_attachments (
  id CHAR(36) PRIMARY KEY,
  bug_report_id CHAR(36) NOT NULL,
  storage_key VARCHAR(500) NOT NULL,
  file_name VARCHAR(255) NOT NULL,
  content_type VARCHAR(100) NOT NULL,
  size_bytes INT UNSIGNED NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,

  FOREIGN KEY (bug_report_id) REFERENCES bug_reports(id) ON DELETE CASCADE,
  INDEX idx_bug_report_id (bug_report_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
