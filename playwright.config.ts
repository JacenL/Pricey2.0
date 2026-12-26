import path from "node:path";
import { defineConfig, devices } from "@playwright/test";

const dbPort = process.env.E2E_DB_PORT ?? "5439";
const appPort = process.env.E2E_APP_PORT ?? "3100";
const baseURL = `http://localhost:${appPort}`;
const redirectScript = path.resolve(import.meta.dirname, "tests/e2e/redirect.mjs");
const testSessionKey = Buffer.from("pricey-e2e-test-session-key-32b!").toString("base64");

export default defineConfig({
  testDir: "./tests/e2e",
  retries: 0,
  workers: 1,
  use: {
    baseURL,
    trace: "retain-on-failure",
  },
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"] },
    },
  ],
  webServer: [
    {
      command: "node tests/e2e/database.ts",
      url: `http://127.0.0.1:${dbPort}/health`,
      reuseExistingServer: false,
      env: {
        E2E_DB_PORT: dbPort,
      },
    },
    {
      command: `pnpm exec next start -H localhost -p ${appPort}`,
      url: `${baseURL}/password`,
      reuseExistingServer: false,
      env: {
        DATABASE_URL: "postgres://test:test@db.test.invalid/test",
        SESSION_KEY: testSessionKey,
        E2E_DB_PORT: dbPort,
        NODE_OPTIONS: `--import ${redirectScript}`,
      },
    },
  ],
});
