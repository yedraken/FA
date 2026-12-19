import { defineConfig } from "@playwright/test";

// UI smoke suite against the static export. CI uses the runner's preinstalled Chrome (PW_CHANNEL=chrome);
// locally set PW_EXECUTABLE to a Chrome/Chromium binary, or run `npx playwright install chromium`.
const channel = process.env.PW_CHANNEL;
const executablePath = process.env.PW_EXECUTABLE;
const launchOptions = executablePath ? { executablePath } : {};

export default defineConfig({
  testDir: "e2e",
  timeout: 60_000,
  fullyParallel: true,
  workers: process.env.CI ? 2 : undefined,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL: "http://127.0.0.1:4173",
    ...(channel ? { channel } : {}),
    launchOptions,
    trace: "retain-on-failure",
  },
  projects: [
    { name: "windows-desktop", use: { viewport: { width: 1366, height: 768 } } },
    {
      name: "android-phone",
      use: {
        viewport: { width: 360, height: 800 },
        deviceScaleFactor: 2,
        isMobile: true,
        hasTouch: true,
        userAgent: "Mozilla/5.0 (Linux; Android 14; SM-A145F) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36",
      },
    },
  ],
  webServer: {
    command: "node e2e/serve.mjs out",
    url: "http://127.0.0.1:4173/",
    reuseExistingServer: !process.env.CI,
    timeout: 30_000,
  },
});
