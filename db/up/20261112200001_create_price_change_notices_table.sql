-- Who must be told about a price change: one row per live subscriber, written when the change is
-- booked. sent_at NULL = not told yet. No email is sent yet — this table is the hook the email sender
-- will read (pricing.ts: sendPriceChangeNotices). Email is a snapshot, like payment_logs.
CREATE TABLE price_change_notices (
  id CHAR(36) PRIMARY KEY,
  price_change_id CHAR(36) NOT NULL,
  user_id VARCHAR(36) NULL,
  email VARCHAR(255) NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  sent_at DATETIME NULL,

  FOREIGN KEY (price_change_id) REFERENCES price_changes(id) ON DELETE CASCADE,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL,
  UNIQUE KEY uq_change_user (price_change_id, user_id),
  INDEX idx_unsent (sent_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
