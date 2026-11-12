-- superadmin: everything.
INSERT IGNORE INTO role_permissions (role_id, permission_id)
  SELECT 'f1000000-0000-4000-8000-000000000001', id FROM permissions;

-- support: can look, can't send money back.
INSERT IGNORE INTO role_permissions (role_id, permission_id)
  SELECT 'f1000000-0000-4000-8000-000000000002', id FROM permissions
  WHERE code IN ('payments.refunds.view', 'payments.logs.view');
