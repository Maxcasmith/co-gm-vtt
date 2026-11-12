-- One row per thing a user can be allowed to do, e.g. 'payments.refunds.decide'.
-- Code checks permissions by code, never by role — roles are just named bundles of permissions.
CREATE TABLE permissions (
  id CHAR(36) PRIMARY KEY,
  code VARCHAR(64) NOT NULL UNIQUE,
  description VARCHAR(255) NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
