-- licenses used to be created by the api at boot (initLicensesTable). Migrations own it now so the
-- payments service can rely on it existing. IF NOT EXISTS: databases the api already booted against
-- keep their table and rows.
CREATE TABLE IF NOT EXISTS licenses (
  id CHAR(36) PRIMARY KEY,
  name VARCHAR(255) NOT NULL,
  email_address VARCHAR(255) NOT NULL,
  license_code VARCHAR(64) NOT NULL UNIQUE,
  redeemed_at DATETIME NULL,
  -- Set when the purchase behind a license is refunded. The desktop app re-checks its license against
  -- the DB on every boot, and a revoked license no longer matches.
  revoked_at DATETIME NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
);
