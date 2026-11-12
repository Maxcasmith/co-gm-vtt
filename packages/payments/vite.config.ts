import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// The payments UI. Dev: http://localhost:5175, with /api and /webhooks proxied to the payments
// server on :3002 (so the browser sees one origin). Build: dist/ui, served by the server itself.
// Styling comes from the web package (@web/...) so payments looks like the rest of the site.
export default defineConfig({
  root: "src/ui",
  // Read VITE_* from this package's .env (Vite would otherwise look in root, i.e. src/ui).
  envDir: fileURLToPath(new URL(".", import.meta.url)),
  // Web's static files (paper textures, fonts, icons) — the parchment styles load them by URL.
  publicDir: fileURLToPath(new URL("../web/public", import.meta.url)),
  plugins: [react()],
  resolve: {
    alias: {
      "@web": fileURLToPath(new URL("../web/src", import.meta.url)),
      "@": fileURLToPath(new URL("./src", import.meta.url)),
    },
  },
  server: {
    port: 5175,
    // Let the payments server answer CORS (incl. preflights). Vite's own CORS replies to
    // OPTIONS itself, without Allow-Credentials, so web's cookie POSTs fail as a NetworkError.
    cors: false,
    // Trailing slashes matter: "/api" alone would also catch the module file /api.ts.
    proxy: { "/api/": "http://localhost:3002", "/webhooks/": "http://localhost:3002" },
  },
  build: { outDir: "../../dist/ui", emptyOutDir: true },
});
