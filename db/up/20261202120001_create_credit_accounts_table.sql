-- Each account's credit balance, in millicredits (1 credit = 1000 millicredits = $0.01 retail): one model call
-- often costs a fraction of a credit. Two buckets, the allowance spent first:
--  * allowance_milli: a Cloud subscription's monthly allowance. Set (not added to) on every renewal, 0 once the
--    subscription's access ends. Never negative.
--  * purchased_milli: bought credit packs. Never expires. May go slightly negative: a request already running
--    finishes its calls, and the next one is refused until the account is topped up (the markup covers it).
-- credit_ledger holds the history; this row is the running total, changed in the same transaction.
CREATE TABLE credit_accounts (
  id CHAR(36) PRIMARY KEY,
  user_id VARCHAR(36) NOT NULL UNIQUE,
  allowance_milli BIGINT NOT NULL DEFAULT 0,
  purchased_milli BIGINT NOT NULL DEFAULT 0,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,

  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
