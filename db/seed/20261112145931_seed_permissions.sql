INSERT IGNORE INTO permissions (id, code, description) VALUES
  ('f0000000-0000-4000-8000-000000000001', 'payments.refunds.view', 'See every refund request'),
  ('f0000000-0000-4000-8000-000000000002', 'payments.refunds.decide', 'Approve or deny refund requests (approving sends money back)'),
  ('f0000000-0000-4000-8000-000000000003', 'payments.logs.view', 'See every customer''s payment history'),
  ('f0000000-0000-4000-8000-000000000004', 'roles.manage', 'Grant and revoke roles on accounts'),
  ('f0000000-0000-4000-8000-000000000005', 'products.manage', 'Schedule product price changes'),
  ('f0000000-0000-4000-8000-000000000006', 'discounts.manage', 'Create and deactivate promo codes'),
  ('f0000000-0000-4000-8000-000000000007', 'admin.access', 'Open the game admin panel (SaaS). Superadmin only: it can delete any game and change every AI setting');
