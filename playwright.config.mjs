// End-to-end tests: `npm run test:e2e` (all browsers) or
// `npx playwright test --project=chromium` for one.
//
// Two servers:
//   - 8765: the repo root as plain static files. Tests add ?engine=fake so the
//     scripted engine runs and no model is downloaded.
//   - 8766: the FastAPI app with the mock YOLO detector, for the server-mode
//     project (tests/e2e/server.spec.js).
import { defineConfig, devices } from "@playwright/test";

const STATIC_PORT = 8765;
const SERVER_PORT = 8766;
const isCI = Boolean(process.env.CI);
const python = process.env.PYTHON || "python3";

const browsers = [
  { name: "chromium", use: { ...devices["Desktop Chrome"] } },
  { name: "firefox", use: { ...devices["Desktop Firefox"] } },
  { name: "webkit", use: { ...devices["Desktop Safari"] } },
];

export default defineConfig({
  testDir: "tests/e2e",
  testMatch: "**/*.spec.js",
  fullyParallel: true,
  forbidOnly: isCI,
  retries: isCI ? 1 : 0,
  workers: isCI ? 2 : undefined,
  timeout: 45_000,
  expect: { timeout: 10_000 },
  reporter: isCI ? [["list"], ["html", { open: "never" }]] : [["list"]],
  outputDir: "test-results/e2e",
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
      command: `${python} -m http.server ${STATIC_PORT} --bind 127.0.0.1`,
      url: `http://127.0.0.1:${STATIC_PORT}/index.html`,
      reuseExistingServer: !isCI,
      timeout: 30_000,
      stdout: "ignore",
      stderr: "ignore",
    },
    {
      command: `${python} -m app --mock --port ${SERVER_PORT}`,
      url: `http://127.0.0.1:${SERVER_PORT}/health`,
      reuseExistingServer: !isCI,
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
