import { defineConfig } from "@playwright/test";
export default defineConfig({
  testDir: "./tests/browser",
  workers: 2,
  use: {
    baseURL: "http://127.0.0.1:4173",
    launchOptions: { executablePath: process.env.CHROMIUM_PATH || undefined },
  },
  webServer: {
    command:
      "npm run build && npx --no-install vite preview --host 127.0.0.1 --port 4173 --strictPort",
    env: {
      VITE_SUPABASE_URL: "http://127.0.0.1:54321",
      VITE_SUPABASE_PUBLISHABLE_KEY: "chave-publica-de-teste",
    },
    url: "http://127.0.0.1:4173",
    reuseExistingServer: false,
  },
});
