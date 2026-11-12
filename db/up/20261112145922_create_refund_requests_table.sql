-- A customer asking for their money back. Every request is reviewed by a person (manual review).
--  * reason is a fixed list so requests can be filtered; details is the customer's own words.
--  * Window: 14 days from purchase, EXCEPT reason = 'product_fault' which is accepted at any time
--    (Australian Consumer Law: refunds for faulty goods can't be time-limited). Enforced in the
--    payments service, not here.
--  * Only one open (pending) request per payment. Enforced in the payments service, which locks the
--    payment_logs row (SELECT ... FOR UPDATE) before checking, so two simultaneous requests can't both
--    get in. (A unique generated column would do it in the DB, but MariaDB rejects one here.)
CREATE TABLE refund_requests (
  id CHAR(36) PRIMARY KEY,
  user_id VARCHAR(36) NULL,
  payment_log_id CHAR(36) NOT NULL,
  reason ENUM('changed_mind', 'accidental_purchase', 'not_as_described', 'product_fault', 'other') NOT NULL,
  details VARCHAR(2000) NOT NULL,
  status ENUM('pending', 'approved', 'denied') NOT NULL DEFAULT 'pending',
  decided_by VARCHAR(36) NULL,
  decision_note VARCHAR(2000) NULL,
  decided_at DATETIME NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,

  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL,
  FOREIGN KEY (payment_log_id) REFERENCES payment_logs(id) ON DELETE RESTRICT,
  FOREIGN KEY (decided_by) REFERENCES users(id) ON DELETE SET NULL,
  INDEX idx_payment_log_id (payment_log_id),
  INDEX idx_status (status),
  INDEX idx_user_id (user_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
