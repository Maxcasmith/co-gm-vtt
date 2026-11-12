import dotenv from "dotenv";

// DB credentials: this package's .env first, then the api's (same MySQL server). The database
// name is forced to co_gm_vtt_test by vitest.config.ts and is never overridden here.
dotenv.config({ path: [".env", "../api/.env"], quiet: true, override: false });
process.env.MYSQL_DATABASE = "co_gm_vtt_test";
