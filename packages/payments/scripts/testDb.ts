// Creates (or wipes) the local co_gm_vtt_test database and runs every migration + seed into it.
// Used by integration and e2e tests; never touches the dev database.
import { execSync } from "node:child_process";
import dotenv from "dotenv";
import mysql from "mysql2/promise";

dotenv.config({ path: [".env", "../api/.env"], quiet: true });
const env: NodeJS.ProcessEnv = { ...process.env, MYSQL_DATABASE: "co_gm_vtt_test" };

const conn = await mysql.createConnection({
  host: env.MYSQL_HOST || "localhost",
  port: Number(env.MYSQL_PORT) || 3306,
  user: env.MYSQL_USER || "root",
  password: env.MYSQL_PASSWORD || "",
});
await conn.query("CREATE DATABASE IF NOT EXISTS co_gm_vtt_test CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci");
await conn.end();

execSync("pnpm --filter api migrate:fresh", { stdio: "inherit", env });
execSync("pnpm --filter api seed", { stdio: "inherit", env });
