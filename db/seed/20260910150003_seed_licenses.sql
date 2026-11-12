-- Licenses are a desktop-only concept (one-time purchase) — cloud/web is a
-- subscription and never gets a license row.
INSERT IGNORE INTO licenses (id, name, email_address, license_code, redeemed_at, created_at, updated_at) VALUES
  ('b0000000-0000-4000-8000-000000000002', 'Demo Two', 'demo2@example.com', 'DEMO-LICENSE-0002', NOW(), NOW(), NOW());
