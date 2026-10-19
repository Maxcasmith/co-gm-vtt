-- 2026-10 model refresh: the catalog is exactly the models in docs/MODEL-CHOICE.md (Claude 5.x, GPT-6 / GPT-5.6 / GPT-5.5 /
-- GPT-5.4, DeepSeek V4.1 Flash and V4 Pro, Kimi K3 / K2.6 / K2.7 Code, Qwen3.8 Max and Flash). Seeds re-run in filename
-- order, so 20260910160000_seed_models.sql re-inserts its older rows each run and this file, running after it, upserts
-- the current list and deletes everything else. `deepseek-v4-flash` is gone: DeepSeek retired it for `deepseek-flash`.
-- Mirrors LOCAL_STORY_PROVIDERS in packages/client/src/useModelCatalog.ts.
INSERT INTO models (id, code, provider_id, label, supports_effort, sort_order) VALUES
  ('e0000000-0000-4000-8000-000000000020', 'claude-fable-5-1', 'd0000000-0000-4000-8000-000000000001', 'Claude Fable 5.1', FALSE, 0),
  ('e0000000-0000-4000-8000-000000000021', 'claude-opus-5-5', 'd0000000-0000-4000-8000-000000000001', 'Claude Opus 5.5', FALSE, 1),
  ('e0000000-0000-4000-8000-000000000022', 'claude-sonnet-5-5', 'd0000000-0000-4000-8000-000000000001', 'Claude Sonnet 5.5', FALSE, 2),
  ('e0000000-0000-4000-8000-000000000023', 'claude-haiku-5-5', 'd0000000-0000-4000-8000-000000000001', 'Claude Haiku 5.5', FALSE, 3),

  ('e0000000-0000-4000-8000-000000000025', 'gpt-6-astra', 'd0000000-0000-4000-8000-000000000002', 'GPT-6 Astra', TRUE, 4),
  ('e0000000-0000-4000-8000-000000000024', 'gpt-6.1-sol', 'd0000000-0000-4000-8000-000000000002', 'GPT-6.1 Sol', TRUE, 5),
  ('e0000000-0000-4000-8000-000000000026', 'gpt-6-luna', 'd0000000-0000-4000-8000-000000000002', 'GPT-6 Luna', TRUE, 6),
  ('e0000000-0000-4000-8000-000000000027', 'gpt-5.6-sol', 'd0000000-0000-4000-8000-000000000002', 'GPT-5.6 Sol', TRUE, 7),
  ('e0000000-0000-4000-8000-000000000028', 'gpt-5.6-terra', 'd0000000-0000-4000-8000-000000000002', 'GPT-5.6 Terra', TRUE, 8),
  ('e0000000-0000-4000-8000-000000000029', 'gpt-5.6-luna', 'd0000000-0000-4000-8000-000000000002', 'GPT-5.6 Luna', TRUE, 9),
  ('e0000000-0000-4000-8000-000000000005', 'gpt-5.5', 'd0000000-0000-4000-8000-000000000002', 'GPT-5.5', TRUE, 10),
  ('e0000000-0000-4000-8000-000000000007', 'gpt-5.4', 'd0000000-0000-4000-8000-000000000002', 'GPT-5.4', TRUE, 11),
  ('e0000000-0000-4000-8000-000000000006', 'gpt-5.4-mini', 'd0000000-0000-4000-8000-000000000002', 'GPT-5.4 Mini', TRUE, 12),

  ('e0000000-0000-4000-8000-000000000030', 'deepseek-flash', 'd0000000-0000-4000-8000-000000000003', 'DeepSeek V4.1 Flash', TRUE, 13),
  ('e0000000-0000-4000-8000-000000000015', 'deepseek-v4-pro', 'd0000000-0000-4000-8000-000000000003', 'DeepSeek V4 Pro', TRUE, 14),

  ('e0000000-0000-4000-8000-000000000016', 'kimi-k3', 'd0000000-0000-4000-8000-000000000004', 'Kimi K3', TRUE, 15),
  ('e0000000-0000-4000-8000-000000000018', 'kimi-k2.6', 'd0000000-0000-4000-8000-000000000004', 'Kimi K2.6', FALSE, 16),
  ('e0000000-0000-4000-8000-000000000017', 'kimi-k2.7-code', 'd0000000-0000-4000-8000-000000000004', 'Kimi K2.7 Code', FALSE, 17),

  ('e0000000-0000-4000-8000-000000000019', 'qwen3.8-max', 'd0000000-0000-4000-8000-000000000005', 'Qwen3.8 Max', FALSE, 18),
  ('e0000000-0000-4000-8000-000000000031', 'qwen3.8-flash', 'd0000000-0000-4000-8000-000000000005', 'Qwen3.8 Flash', FALSE, 19)
ON DUPLICATE KEY UPDATE label = VALUES(label), supports_effort = VALUES(supports_effort), sort_order = VALUES(sort_order);

DELETE FROM models WHERE code NOT IN ('claude-fable-5-1', 'claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5', 'gpt-6-astra', 'gpt-6.1-sol', 'gpt-6-luna', 'gpt-5.6-sol', 'gpt-5.6-terra', 'gpt-5.6-luna', 'gpt-5.5', 'gpt-5.4', 'gpt-5.4-mini', 'deepseek-flash', 'deepseek-v4-pro', 'kimi-k3', 'kimi-k2.6', 'kimi-k2.7-code', 'qwen3.8-max', 'qwen3.8-flash');
