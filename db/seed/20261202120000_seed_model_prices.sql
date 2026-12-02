-- List prices, USD per million tokens, from docs/MODEL-CHOICE.md (researched 2026-10-19; DeepSeek re-checked
-- 2026-10-31). DeepSeek's are its peak rates: it charges less off-peak, we charge the higher. Image models bill by
-- tokens: $8/M image input, $30/M image output (gpt-image-2.5 family, researched 2026-12-02).
-- Re-running this resets prices to these values.
INSERT INTO model_prices (id, model_key, input_per_m, cached_per_m, output_per_m, per_image) VALUES
  ('f0000000-0000-4000-8000-000000000001', 'claude/claude-fable-5-1', 10.00, 0.25, 50.00, NULL),
  ('f0000000-0000-4000-8000-000000000002', 'claude/claude-opus-5-5', 4.00, 0.20, 20.00, NULL),
  ('f0000000-0000-4000-8000-000000000003', 'claude/claude-sonnet-5-5', 2.00, 0.20, 10.00, NULL),
  ('f0000000-0000-4000-8000-000000000004', 'claude/claude-haiku-5-5', 0.10, NULL, 0.50, NULL),
  ('f0000000-0000-4000-8000-000000000005', 'openai/gpt-6-astra', 10.00, 1.00, 50.00, NULL),
  ('f0000000-0000-4000-8000-000000000006', 'openai/gpt-6.1-sol', 2.00, 0.10, 10.00, NULL),
  ('f0000000-0000-4000-8000-000000000007', 'openai/gpt-6-luna', 0.10, 0.01, 0.50, NULL),
  ('f0000000-0000-4000-8000-000000000008', 'openai/gpt-5.6-sol', 4.00, 0.40, 20.00, NULL),
  ('f0000000-0000-4000-8000-000000000009', 'openai/gpt-5.6-terra', 2.00, 0.20, 12.00, NULL),
  ('f0000000-0000-4000-8000-000000000010', 'openai/gpt-5.6-luna', 0.20, 0.02, 1.20, NULL),
  ('f0000000-0000-4000-8000-000000000011', 'openai/gpt-5.5', 5.00, 0.50, 30.00, NULL),
  ('f0000000-0000-4000-8000-000000000012', 'openai/gpt-5.4', 2.50, 0.25, 15.00, NULL),
  ('f0000000-0000-4000-8000-000000000013', 'openai/gpt-5.4-mini', 0.75, 0.075, 4.50, NULL),
  ('f0000000-0000-4000-8000-000000000014', 'deepseek/deepseek-flash', 0.30, 0.006, 1.20, NULL),
  ('f0000000-0000-4000-8000-000000000015', 'deepseek/deepseek-v4-pro', 1.32, 0.044, 3.96, NULL),
  ('f0000000-0000-4000-8000-000000000016', 'kimi/kimi-k3', 3.00, 0.30, 15.00, NULL),
  ('f0000000-0000-4000-8000-000000000017', 'kimi/kimi-k2.6', 0.95, NULL, 4.00, NULL),
  ('f0000000-0000-4000-8000-000000000018', 'kimi/kimi-k2.7-code', 0.95, NULL, 4.00, NULL),
  ('f0000000-0000-4000-8000-000000000019', 'qwen/qwen3.8-max', 2.00, 0.20, 6.00, NULL),
  ('f0000000-0000-4000-8000-000000000020', 'qwen/qwen3.8-flash', 0.15, 0.015, 0.47, NULL),
  ('f0000000-0000-4000-8000-000000000021', 'openai/gpt-image-2.5-flare', 8.00, NULL, 30.00, NULL),
  ('f0000000-0000-4000-8000-000000000022', 'openai/gpt-image-2.5-sunburst', 8.00, NULL, 30.00, NULL)
ON DUPLICATE KEY UPDATE input_per_m = VALUES(input_per_m), cached_per_m = VALUES(cached_per_m),
  output_per_m = VALUES(output_per_m), per_image = VALUES(per_image);
