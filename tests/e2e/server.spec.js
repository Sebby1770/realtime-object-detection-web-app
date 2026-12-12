import { test, expect } from "@playwright/test";

test("URL and saved preferences cannot grant server upload consent", async ({page,baseURL}) => {
  const uploads = [];
  page.on("request", request => {
    if (request.method() === "POST") uploads.push(request.url());
  });
  await page.goto("/?engine=server&debug");
  await page.waitForFunction(() => window.__rtd?.state.serverAvailable);
  await expect(page.locator("#runtimeLocation")).toHaveText("Browser engine");
  await page.locator("#engineSettings summary").click();
  const server = page.locator('input[name=engine][value=server]');
  page.once("dialog", async d => { expect(d.message()).toContain(baseURL); await d.dismiss(); });
  await server.click();
  await expect(server).not.toBeChecked();
  expect(uploads).toEqual([]);
  page.once("dialog", d => d.accept());
  await server.click();
  await expect(page.locator("#runtimeLocation")).toHaveText("Simulated server");
  await page.locator('[data-sample="kitchen"]').click();
  await expect(page.locator("#frameExport")).toBeEnabled();
  expect(uploads).toHaveLength(1);
  expect(uploads[0]).toContain(baseURL + "/api/detect");
  await page.reload();
  await page.waitForFunction(() => window.__rtd?.state.serverAvailable);
  await expect(page.locator("#runtimeLocation")).toHaveText("Browser engine");
});
