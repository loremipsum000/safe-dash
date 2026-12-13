import { defineConfig } from "@playwright/test";

const baseURL = "http://127.0.0.1:38492";
export default defineConfig({
  testDir: "./test",
  testMatch: "browser.spec.ts",
  workers: 1,
  reporter: "line",
  use: {
    baseURL,
    launchOptions: { ignoreDefaultArgs: ["--hide-scrollbars"] },
  },
  webServer: {
    command: "pnpm start -p 38492",
    url: baseURL,
    env: { SNAPSHOT_MODE: "1", NEXT_TELEMETRY_DISABLED: "1" },
  },
});
