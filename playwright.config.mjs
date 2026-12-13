// End-to-end tests: `npm run test:e2e` (all browsers) or
// `npx playwright test --project=chromium` for one.
//
// Two servers:
//   - 18765: the repo root as plain static files. Tests add ?engine=fake so the
//     scripted engine runs and no model is downloaded.
//   - 18766: the FastAPI app with the mock YOLO detector, for the server-mode
//     project (tests/e2e/server.spec.js).
import { defineConfig, devices } from "@playwright/test";

const STATIC_PORT = Number(process.env.PW_STATIC_PORT || 18765);
const SERVER_PORT = Number(process.env.PW_SERVER_PORT || 18766);
const isCI = Boolean(process.env.CI);
const python = process.env.PYTHON || "python3";

const browsers = [
  { name: "chromium", use: { ...devices["Desktop Chrome"], ...(process.env.PLAYWRIGHT_CHROME ? {channel:"chrome"} : {}) } },
  { name: "firefox", use: { ...devices["Desktop Firefox"] } },
  { name: "webkit", use: { ...devices["Desktop Safari"] } },
];

export default defineConfig({
  testDir: "tests/e2e",
  testMatch: "**/*.spec.js",
  fullyParallel: true,
  forbidOnly: isCI,
  retries: isCI ? 1 : 0,
  workers: 2,
  timeout: 45_000,
  expect: { timeout: 10_000 },
  reporter: isCI ? [["list"], ["html", { open: "never" }]] : [["list"]],
  outputDir: `test-results/e2e-${STATIC_PORT}`,
  use: {
    actionTimeout: 10_000,
    navigationTimeout: 20_000,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [
    ...browsers.map((browser) => ({
      name: browser.name,
      testIgnore: "**/server.spec.js",
      use: { ...browser.use, baseURL: `http://127.0.0.1:${STATIC_PORT}` },
    })),
    ...browsers.map((browser) => ({
      name: `server-${browser.name}`,
      testMatch: "**/server.spec.js",
      use: { ...browser.use, baseURL: `http://127.0.0.1:${SERVER_PORT}` },
    })),
  ],
  webServer: [
    {
      command: `${python} -S -m app --browser --port ${STATIC_PORT}`,
      url: `http://127.0.0.1:${STATIC_PORT}/index.html`,
      reuseExistingServer: false,
      timeout: 30_000,
      stdout: "ignore",
      stderr: "ignore",
    },
    {
      command: `${python} -m app --mock --port ${SERVER_PORT}`,
      url: `http://127.0.0.1:${SERVER_PORT}/health`,
      reuseExistingServer: false,
      timeout: 60_000,
      env: {
        YOLO_WARMUP: "0",
        WS_ALLOWED_ORIGINS: `http://127.0.0.1:${SERVER_PORT}`,
      },
      stdout: "ignore",
      stderr: "pipe",
    },
  ],
});
