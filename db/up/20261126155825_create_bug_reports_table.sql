-- A signed-in user reporting a bug or making a suggestion from the web "Report a bug" page.
--  * Enum values mirror BUG_REPORT_* lists in packages/shared/src/types/bugReport.ts — change both together.
--  * steps is required for type = 'bug', enforced in the API (zod), not here.
--  * status is for later triage; submission always writes 'new'.
CREATE TABLE bug_reports (
  id CHAR(36) PRIMARY KEY,
  user_id VARCHAR(36) NOT NULL,
  type ENUM('bug', 'suggestion') NOT NULL,
  summary VARCHAR(200) NOT NULL,
  description VARCHAR(5000) NOT NULL,
  steps VARCHAR(5000) NULL,
  frequency ENUM('always', 'sometimes', 'once') NOT NULL,
  category ENUM(
    'character_creation', 'exploration', 'combat', 'rules', 'spells_features', 'items_loot', 'dungeons',
    'npcs_dialogue', 'downtime_calendar', 'ui_menus', 'ai_providers', 'account_billing', 'performance_crash', 'other'
  ) NOT NULL,
  play_mode ENUM('solo', 'multiplayer') NOT NULL,
  edition ENUM('cloud', 'desktop') NOT NULL,
  app_version VARCHAR(40) NOT NULL,
  ai_model VARCHAR(200) NULL,
  campaign_name VARCHAR(200) NULL,
  importance ENUM('high', 'medium', 'low') NULL,
  user_agent VARCHAR(500) NULL,
  status ENUM('new', 'triaged', 'resolved', 'wont_fix') NOT NULL DEFAULT 'new',
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,

  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  INDEX idx_user_id (user_id),
  INDEX idx_status (status),
  INDEX idx_created_at (created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
