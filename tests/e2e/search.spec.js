import { test, expect } from "@playwright/test";
import { readFile } from "node:fs/promises";

test.beforeEach(async ({page}) => {
  await page.goto("/?engine=fake");
  await expect(page.locator("#osdObjects")).toHaveText("4");
});

test.afterEach(async ({page}) => {
  expect((await page.pageErrors()).map(error => error.message)).toEqual([]);
});

test("photo search reaches below the monitor threshold, keeps filters and opens the selected original", async ({page}) => {
  await page.locator("#uploadDetect").setInputFiles(["static/samples/kitchen.jpg", "static/samples/desk.jpg"]);
  await expect(page.locator(".image-review-item[data-status=ready]")).toHaveCount(2);
  await page.keyboard.press("/");
  await expect(page.locator("#findScope")).toHaveText("My photos");
  await expect(page.locator("#findTerm")).toBeFocused();
  await expect(page.locator("#findVTT")).toBeHidden();
  await expect(page.locator("#findShare")).toBeHidden();
  await expect(page.locator("#findCards canvas:visible")).toHaveCount(2);

  const score = page.locator("#findScore");
  // The test engine's 30% laptop is below the monitor's 35% threshold.
  await expect(score).toHaveAttribute("min", "5");
  await score.fill("30");
  await page.getByRole("button", {name:"Include laptop"}).click();
  await score.fill("31");
  await expect(page.locator("#findEmpty")).toBeVisible();
  await expect(page.locator("#findCSV")).toBeDisabled();
  await score.fill("30");
  await expect(page.locator("#findCards .find-tags")).toHaveText(["laptop", "laptop"]);
  await page.locator("#findCards > button").filter({hasText:"desk.jpg"}).click();
  await expect(page.locator("#monitorTitle")).toHaveText("desk.jpg");
  await expect(page.locator(".image-review-item[aria-pressed=true]")).toContainText("desk.jpg");
  await expect(page.locator("#detectionList")).toContainText("person");
  await expect(page.locator("#detectionList")).not.toContainText("laptop");

  await page.locator("#openSearch").click();
  await expect(score).toHaveValue("30");
  await expect(page.getByRole("button", {name:"Include laptop"})).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("Escape");
  await expect(page.locator("#searchDialog")).toBeHidden();
  await expect(page.locator("#findCards canvas")).toHaveCount(0);
});

test("paging and CSV cover the complete batch while skipping unreadable photos", async ({page}) => {
  const buffer = await readFile("static/samples/desk.jpg");
  const photos = Array.from({length:10}, (_, i) => ({name:"scene-" + i + ".jpg", mimeType:"image/jpeg", buffer}));
  photos.push({name:"broken.jpg", mimeType:"image/jpeg", buffer:Buffer.from("not an image")});
  await page.locator("#uploadDetect").setInputFiles(photos);
  await page.locator("#openSearch").click();
  await expect(page.locator("#findInfo")).toContainText("1 unavailable");
  await expect(page.locator("#findSummary")).toHaveText("10 photos");
  await expect(page.locator("#findCards > button")).toHaveCount(9);
  await page.locator("#findNext").click();
  await expect(page.locator("#findPage")).toHaveText("2 / 2");
  await expect(page.locator("#findCards > button")).toContainText("scene-9.jpg");

  const pending = page.waitForEvent("download");
  await page.locator("#findCSV").click();
  const csv = await readFile(await (await pending).path(), "utf8");
  const rows = csv.trim().split(/\r?\n/).slice(1);
  expect(rows.map(line => line.split(",")[0])).toEqual(photos.slice(0, 10).map(p => p.name));
  await page.locator("#findCards > button").click();
  await expect(page.locator("#monitorTitle")).toHaveText("scene-9.jpg");
});

test("mobile filters combine labels without exposing thumbnails in privacy mode", async ({page}) => {
  await page.setViewportSize({width:375, height:812});
  await page.locator("#panel-detect summary").filter({hasText:"Overlay"}).click();
  await page.locator("#privacyToggle").check({force:true});
  await page.locator("#openSearch").click();
  await expect(page.locator("#findInfo")).toContainText("Thumbnails hidden");
  await expect(page.locator("#findCards canvas, #findCards img")).toHaveCount(0);
  await expect(page.locator("#findClose")).toBeFocused();
  await page.getByRole("button", {name:"Include person"}).click();
  await page.getByRole("button", {name:"Include cup"}).click();
  await expect(page.locator("#findEmpty")).toBeVisible();
  await page.locator("#findMode").selectOption("any");
  await expect(page.locator("#findCards > button")).toHaveCount(5);
  await page.getByRole("button", {name:"Remove person"}).click();
  await expect(page.locator("#findCards > button")).toHaveCount(2);
  await expect(page.locator("#findCards .find-preview")).toHaveText(["Preview hidden", "Preview hidden"]);
  expect(await page.locator("#searchDialog").evaluate(d => d.scrollWidth <= d.clientWidth)).toBe(true);
  await page.locator("#findClose").click();
  await expect(page.locator("#searchDialog")).toBeHidden();
  await expect(page.locator("#privacyToggle")).toBeChecked();
});

test("a gallery link restores the selected filters without copying private URL parameters", async ({page}) => {
  // Exercise the manual copy fallback without changing the system clipboard.
  await page.evaluate(() => Object.defineProperty(navigator, "clipboard", {value:undefined}));
  await page.locator("#openSearch").click();
  await page.getByRole("button", {name:"Include bicycle"}).click();
  await page.getByRole("button", {name:"Exclude dog"}).click();
  await page.locator("#findShare").click();
  await expect(page.locator("#findURL")).toBeVisible();
  const link = new URL(await page.locator("#findURL").inputValue());
  expect(link.search).toBe("");
  expect(link.hash).toBe("#find=bicycle&without=dog");
  await page.goto(link.href);
  await expect(page.locator("#findCards > button")).toContainText("Cyclist");
  await expect(page.getByRole("button", {name:"Exclude dog"})).toHaveAttribute("aria-pressed", "true");
  await page.locator("#findClose").click();
  await page.goto(link.origin + link.pathname + "#find=dog&without=bicycle");
  await expect(page.locator("#findCards > button")).toContainText("Boulevard");
});

test("the example switches search scope and decodes previews without moving the review playhead", async ({page}) => {
  const canDecode = await page.evaluate(() => document.createElement("video").canPlayType('video/mp4; codecs="avc1.64001f"'));
  test.skip(!canDecode, "This runtime has no H.264 decoder.");
  await page.locator("#openSearch").click();
  await page.getByRole("button", {name:"Include bicycle"}).click();
  await page.locator("#findDemo").click();
  await expect(page.locator("#findUnits")).toHaveText("Frames per label");
  await expect(page.locator("#findShare")).toBeVisible();
  await expect(page.locator("#findChips button")).toHaveCount(0);
  await page.locator("#findTerm").fill("bott");
  await expect(page.locator("#findInfo")).toContainText("Previewing");
  await expect(page.locator("#findCards canvas:visible")).toHaveCount(2);
  await expect(page.locator("#rvSeek")).toHaveValue("40");
  await page.locator("#findCards > button").last().click();
  await expect(page.locator("#rvPlayHits")).toBeFocused();
  await expect(page.locator("#rvSeek")).toHaveValue("143");
  await page.locator("#rvEditHits").click();
  await expect(page.getByRole("button", {name:"Remove bottle"})).toBeVisible();
  await page.locator("#findClose").click();
  await expect(page.locator("#rvHitNumber")).toHaveText("2 / 2");
});

test("mobile header controls stay on screen with wider fallback fonts", async ({page}) => {
  await page.addStyleTag({content:":root { --font: Verdana, sans-serif !important; }"});
  for (const width of [320, 355, 375, 381, 390, 414, 440, 441, 480]) {
    await page.setViewportSize({width, height:844});
    const layout = await page.evaluate(() => ({
      width:document.documentElement.scrollWidth,
      right:document.querySelector(".masthead-actions").getBoundingClientRect().right,
    }));
    expect(layout.width, "document at " + width).toBeLessThanOrEqual(width);
    expect(layout.right, "header controls at " + width).toBeLessThanOrEqual(width);
  }
});
