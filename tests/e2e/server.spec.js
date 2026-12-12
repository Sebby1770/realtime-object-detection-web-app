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

test("turning on privacy masks a filtered person on the paused frame", async ({page}) => {
  await page.goto("/?debug");
  await page.waitForFunction(() => window.__rtd?.state.serverAvailable);
  await page.locator("#engineSettings summary").click();
  page.once("dialog", dialog => dialog.accept());
  await page.locator("input[name=engine][value=server]").click();
  await expect(page.locator("#runtimeLocation")).toHaveText("Simulated server");
  await page.locator("summary").filter({hasText:"Class filter"}).click();
  await page.getByRole("button", {name:"cup", exact:true}).click();

  // Use the same server path in browser builds without H.264 support.
  const canDecode = await page.evaluate(() => document.createElement("video").canPlayType('video/mp4; codecs="avc1.64001f"'));
  if (canDecode) {
    await page.locator("#videoFile").setInputFiles("static/samples/bench.mp4");
  } else {
    await page.locator('[data-action="source.synthetic"]').click();
    await page.waitForFunction(() => window.__rtd.state.frameReport?.sampled?.id);
    await page.locator("#pauseButton").click();
  }
  await page.waitForFunction(() => window.__rtd.state.paused && window.__rtd.state.frameReport?.sampled?.id);
  await page.locator("#tab-detect").click();
  await page.locator("summary").filter({hasText:"Overlay"}).click();
  const before = await page.evaluate(() => window.__rtd.state.frameReport);
  expect(before.class_counts).toEqual({cup:1});
  await page.locator("label").filter({has:page.locator("#privacyToggle")}).click();

  // The center of the hidden person must be covered even with the class filter on.
  await expect.poll(() => page.evaluate(() => {
    const {privacyDetections, lastFitted} = window.__rtd.state;
    const person = privacyDetections.find(d => d.label === "person");
    if (!person || !lastFitted) return 0;
    const ctx = document.querySelector("#overlay").getContext("2d");
    const {x, y, width, height} = person.box;
    const center = ctx.getTransform().transformPoint({
      x: lastFitted.x + (x + width / 2) * lastFitted.scale,
      y: lastFitted.y + (y + height / 2) * lastFitted.scale,
    });
    return ctx.getImageData(center.x, center.y, 1, 1).data[3];
  })).toBeGreaterThan(200);
  const after = await page.evaluate(() => window.__rtd.state.frameReport);
  expect(after.detections.map(d => d.label)).toEqual(["cup"]);
  if (canDecode) expect(after.sampled.id).toEqual(before.sampled.id);
});
