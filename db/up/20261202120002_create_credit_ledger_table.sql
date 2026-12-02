-- Every change to an account's credits. Rows are never updated or deleted.
--  * purchase / refund: a credit pack bought or refunded (payment_log_id says which payment)
--  * allowance_reset: a Cloud subscription's allowance set for the month, or cleared when access ends
--  * usage: one model call charged to the game's owner (campaign, model, and what it cost us before markup)
-- delta_allowance_milli + delta_purchased_milli is the change; credit_accounts holds the running total.
CREATE TABLE credit_ledger (
  id CHAR(36) PRIMARY KEY,
  user_id VARCHAR(36) NULL,
  kind ENUM('purchase', 'refund', 'allowance_reset', 'usage') NOT NULL,
  delta_allowance_milli BIGINT NOT NULL DEFAULT 0,
  delta_purchased_milli BIGINT NOT NULL DEFAULT 0,
  payment_log_id CHAR(36) NULL,
  campaign VARCHAR(255) NULL,
  model_key VARCHAR(160) NULL,
  cost_micro_usd BIGINT NULL COMMENT 'usage: what the call cost us, before markup',
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,

  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL,
  FOREIGN KEY (payment_log_id) REFERENCES payment_logs(id) ON DELETE RESTRICT,
  INDEX idx_user_created (user_id, created_at),
  INDEX idx_payment (payment_log_id, kind)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
