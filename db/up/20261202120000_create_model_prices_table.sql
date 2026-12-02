-- What each model costs us, for charging account credits (packages/api/src/credits.ts). List USD per million
-- tokens, before markup (CREDIT_MARKUP in shared). `model_key` is how the usage log names a model,
-- "<provider>/<model>" (usageReport.ts priceKey); image calls are logged with their size after a space
-- ("openai/gpt-image-2.5-flare 1024x640") and priced by the key without it. A model with no row is refused on
-- SaaS: an unpriced call would be free.
CREATE TABLE model_prices (
  id CHAR(36) PRIMARY KEY,
  model_key VARCHAR(128) NOT NULL UNIQUE,
  input_per_m DECIMAL(10, 4) NOT NULL,
  cached_per_m DECIMAL(10, 4) NULL COMMENT 'cache-hit input rate; NULL = the input rate',
  output_per_m DECIMAL(10, 4) NOT NULL,
  per_image DECIMAL(10, 4) NULL COMMENT 'image calls that report no token counts',
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
