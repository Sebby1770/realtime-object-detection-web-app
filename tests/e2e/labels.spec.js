import { test, expect } from "@playwright/test";
import { readFile } from "node:fs/promises";

test.afterEach(async ({page}) => {
  expect((await page.pageErrors()).map(error => error.message)).toEqual([]);
});

async function download(page, selector) {
  const pending = page.waitForEvent("download");
  await page.locator(selector).click();
  return readFile(await (await pending).path());
}

async function rename(page, previous, next) {
  await page.locator("#labObjects button").filter({hasText:previous}).click();
  const field = page.locator("#labLabel");
  await field.fill(next);
  await field.press("Enter");
  await expect(page.locator("#labObjects")).toContainText(next);
}

async function openBatch(page, files) {
  await page.goto("/?engine=fake");
  await page.locator("#uploadDetect").setInputFiles(files);
  await expect(page.locator(".image-review-item[data-status=ready]")).toHaveCount(files.length);
  await page.locator("#openLabels").click();
  await expect(page.locator("#labFrames button")).toHaveCount(files.length);
}

test("correcting Coast changes agreement with reviewed boxes and preserves the original detections", async ({page}) => {
  await page.goto("/");
  await expect(page.locator("#osdObjects")).toHaveText("4");
  await page.keyboard.press("a");
  await expect(page.locator("#labelStudio")).toBeVisible();
  await expect(page.locator("#labName")).toHaveText("Coast");
  await rename(page, /truck/i, "camper");
  await page.locator("#labUndo").click();
  await expect(page.locator("#labObjects")).toContainText(/truck/i);
  await page.locator("#labRedo").click();
  await expect(page.locator("#labObjects")).toContainText("camper");

  await page.locator("#labReview").click();
  await page.locator("#labScores").click();
  const threshold = page.locator("#qaConfidence");
  await expect(threshold).toHaveValue("35");
  const rates = page.locator("#labScorecard .qa-metrics strong");
  await expect(rates).toHaveText(["75%", "75%", "75%"]);
  await threshold.fill("45");
  // The truck at 40% drops out, leaving three matches and one missing camper.
  await expect(rates).toHaveText(["100%", "75%", "85.7%"]);
  const report = JSON.parse(await download(page, "#qaExport"));
  expect(report).toMatchObject({reviewed:1, confidence:0.45, tp:3, fp:0, fn:1});
  expect(report.sweep).toHaveLength(19);

  await page.locator("#labEdit").click();
  await page.locator("#labNext").click();
  await expect(page.locator("#labName")).toHaveText("Boulevard");
  await page.locator("#labPrev").click();
  await expect(page.locator("#labName")).toHaveText("Coast");
  await expect(page.locator("#labObjects")).toContainText("camper");
  await page.locator("#labClose").click();
  await expect(page.locator("#labelStudio")).toBeHidden();
  await expect(page.locator("#detectionList")).toContainText(/truck/i);
  await expect(page.locator("#detectionList")).not.toContainText("camper");
});

test("drawing and keyboard insertion add removable boxes on the linked example", async ({page}) => {
  await page.goto("/?annotate=coast");
  await expect(page.locator("#labName")).toHaveText("Coast");
  const boxes = page.locator("#labObjects button");
  await expect(boxes).toHaveCount(4);
  await page.locator("#labInsert").press("Enter");
  await expect(boxes).toHaveCount(5);
  await page.locator("#labDelete").click();
  await expect(boxes).toHaveCount(4);

  await page.locator("#labDraw").click();
  const canvas = page.locator("#labCanvas");
  await expect(canvas).toBeVisible();
  const {x, y, width, height} = await canvas.boundingBox();
  await page.mouse.move(x + width * 0.43, y + height * 0.38);
  await page.mouse.down();
  await page.mouse.move(x + width * 0.57, y + height * 0.5, {steps:6});
  await page.mouse.up();
  await expect(boxes).toHaveCount(5);
  await page.locator("#labUndo").click();
  await expect(boxes).toHaveCount(4);
});

test("the default dataset exports only reviewed labels with no JPEG entries", async ({page}) => {
  await page.goto("/?annotate=coast");
  await expect(page.locator("#labName")).toHaveText("Coast");
  await rename(page, /truck/i, "camper");
  await page.locator("#labExport").click();
  await expect(page.locator("#labZip")).toBeDisabled();
  await page.locator("#labDismiss").click();
  await page.locator("#labReview").click();
  await page.locator("#labExport").click();
  await expect(page.locator("#labPixels")).not.toBeChecked();
  const zip = await download(page, "#labZip");
  expect(zip.readUInt32LE(0)).toBe(0x04034b50);
  // Image paths also occur inside the COCO index. Check the ZIP directory itself.
  const end = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  expect(end).toBeGreaterThan(0);
  const directory = zip.subarray(zip.readUInt32LE(end + 16), end).toString("utf8");
  expect(directory).toContain("annotations/instances.json");
  expect(directory).toContain("labels/image-0001.txt");
  expect(directory).not.toContain("labels/image-0002.txt");
  expect(directory).not.toContain(".jpg");
  expect(zip.includes("camper")).toBe(true);
});

test("a saved project follows the photos when the batch reopens in reverse order", async ({page}) => {
  const files = ["static/samples/kitchen.jpg", "static/samples/desk.jpg"];
  await openBatch(page, files);
  await page.locator("#labFrames button").last().click();
  await expect(page.locator("#labName")).toContainText("desk.jpg");
  await rename(page, /cup/i, "teacup");
  await page.locator("#labReview").click();
  await page.locator("#labExport").click();
  const buffer = await download(page, "#labSave");
  const saved = JSON.parse(buffer);
  expect(saved.frames).toHaveLength(2);
  expect(saved.frames.map(frame => frame.reviewed)).toEqual([false, true]);
  expect(buffer.toString()).not.toMatch(/desk\.jpg|kitchen\.jpg|data:image|blob:|predictions/);

  await openBatch(page, [...files].reverse());
  await expect(page.locator("#labName")).toContainText("desk.jpg");
  await expect(page.locator("#labObjects")).not.toContainText("teacup");
  await page.locator("#labExport").click();
  const chooser = page.waitForEvent("filechooser");
  await page.locator("#labLoad").click();
  await (await chooser).setFiles({name:"labels.json", mimeType:"application/json", buffer});
  await expect(page.locator("#labObjects")).toContainText("teacup");
});

test("mobile privacy mode prevents opening the editor by button or shortcut", async ({page}) => {
  await page.setViewportSize({width:390, height:844});
  await page.goto("/");
  await expect(page.locator("#openLabels")).toBeEnabled();
  await page.locator("#panel-detect summary").filter({hasText:"Overlay"}).click();
  await page.locator("#privacyToggle").check();
  await expect(page.locator("#openLabels")).toBeDisabled();
  await page.locator("#privacyToggle").blur();
  await page.keyboard.press("a");
  await expect(page.locator("#labelStudio")).toBeHidden();
  await page.locator("#privacyToggle").press("Space");
  await expect(page.locator("#privacyToggle")).not.toBeChecked();
  await page.locator("#openLabels").click();
  await expect(page.locator("#labName")).toHaveText("Coast");
  expect(await page.locator("#labelStudio").evaluate(d => d.scrollWidth <= d.clientWidth)).toBe(true);
});

test("video search opens one representative frame per interval without seeking the main player", async ({page}) => {
  const canDecode = await page.evaluate(() => document.createElement("video").canPlayType('video/mp4; codecs="avc1.64001f"'));
  test.skip(!canDecode, "This runtime has no H.264 decoder.");
  await page.goto("/?demo=bench#find=bottle");
  await expect(page.locator("#findCards > button")).toHaveCount(2);
  await expect(page.locator("#rvSeek")).toHaveValue("40");
  await page.locator("#findAnnotate").click();
  await expect(page.locator("#labFrames button")).toHaveCount(2);
  await expect(page.locator("#labName")).toContainText("0:17.0");
  await expect(page.locator("#labObjects")).toContainText(/bottle/i);
  await page.locator("#labNext").click();
  await expect(page.locator("#labName")).toContainText("0:28.6");
  await expect(page.locator("#labObjects")).toContainText(/bottle/i);
  await page.locator("#labClose").click();
  await expect(page.locator("#rvSeek")).toHaveValue("40");
});

test("a standalone photo retains below-threshold predictions for the scorecard", async ({page}) => {
  await page.goto("/?engine=fake&sample=coast");
  await expect(page.locator("#detectionList")).toContainText("cup");
  await expect(page.locator("#detectionList")).not.toContainText("laptop");
  await page.locator("#openLabels").click();
  await expect(page.locator("#labObjects button")).toHaveCount(2);
  await page.locator("#labReview").click();
  await page.locator("#labScores").click();
  await page.locator("#qaConfidence").fill("25");
  const report = JSON.parse(await download(page, "#qaExport"));
  expect(report).toMatchObject({confidence:0.25, tp:2, fp:1, fn:0});
  expect(report.classes).toEqual(expect.arrayContaining([expect.objectContaining({label:"laptop", fp:1})]));
});

test("reviewed drafts survive threshold changes while untouched photos follow the new setting", async ({page}) => {
  await page.goto("/?annotate=coast");
  await rename(page, /truck/i, "camper");
  await page.locator("#labReview").click();
  await page.locator("#labClose").click();
  await page.locator("#confidenceRange").fill("0.9");
  await expect(page.locator("#osdObjects")).toHaveText("0");
  await page.locator("#openLabels").click();
  await expect(page.locator("#labObjects")).toContainText("camper");
  await page.locator("#labNext").click();
  await expect(page.locator("#labName")).toHaveText("Boulevard");
  await expect(page.locator("#labObjects button")).toHaveCount(1);
  await expect(page.locator("#labObjects")).toContainText("car");
});

test("changing a class commits on the first click on a different box or photo", async ({page}) => {
  await page.goto("/?annotate=coast");
  const label = page.locator("#labLabel");
  await expect(label).toHaveValue("truck");
  await label.fill("camper");
  await page.locator("#labObjects button").first().click();
  await expect(label).toHaveValue("bicycle");
  await label.fill("road bike");
  await page.locator("#labFrames button").nth(1).click();
  await expect(page.locator("#labName")).toHaveText("Boulevard");
  await page.locator("#labPrev").click();
  await expect(page.locator("#labObjects")).toContainText("road bike");
  await expect(page.locator("#labObjects")).toContainText("camper");
});
