import { test, expect } from "@playwright/test";
import { readFile } from "node:fs/promises";

const failures = new WeakMap();
test.beforeEach(({page}) => {
  failures.set(page, []);
  page.on("pageerror", error => failures.get(page).push(error.message));
});
test.afterEach(({page}) => expect(failures.get(page)).toEqual([]));

async function openBench(page) {
  await page.goto("/?debug");
  const canDecode = await page.evaluate(() => document.createElement("video").canPlayType('video/mp4; codecs="avc1.64001f"'));
  test.skip(!canDecode, "This runtime has no H.264 decoder.");
  await page.locator("#openBench").click();
  await expect(page.locator("#rvEvents .rv-event")).toHaveCount(4);
  await expect(page.locator("#rvPoint")).toContainText("sample 41");
}

async function download(page, selector) {
  const response = page.waitForEvent("download");
  await page.locator(selector).click();
  const result = await response;
  return readFile(await result.path());
}

test("threshold, first and last evidence, gap, keyboard and reviewed queue", async ({page}) => {
  const outbound = [];
  page.on("request", r => { if (r.method() !== "GET" || r.url().includes("cdn.jsdelivr.net")) outbound.push(r.url()); });
  await openBench(page);
  await expect(page.locator("#rvCount")).toHaveText("2 matched · 1 to review");
  await expect(page.locator("#rvStats")).toContainText("184/210");
  await page.locator("#rvEnd").click();
  await expect(page.locator("#rvPoint")).toContainText("0:14.4");
  await page.locator("#rvSeek").press("ArrowRight");
  await expect(page.locator("#rvPoint")).toContainText("0:14.6");
  await page.locator("#rvEight").click();
  await expect(page.locator("#rvDiff")).toContainText("Removed 6.4 s");
  await expect(page.locator("#rvDiff")).toContainText("0 scan calls");
  await page.locator("#rvEvents .rv-review").click();
  await page.locator("#rvNote").fill("Camera blocked");
  await page.locator("[data-verdict=Unresolved]").click();
  await expect(page.locator("#rvPending")).toHaveText("1 / 4 reviewed");
  await page.locator("#rvNext").click();
  await expect(page.locator("#rvPoint")).toContainText("0:30.0");
  await page.locator("#rvEvidence summary").click();
  const result = JSON.parse(await download(page, "#rvJSON"));
  expect(result.events[2].decision.note).toBe("Camera blocked");
  expect(result.events[2].gaps[0].kind).toBe("occluded");
  expect(result.rules.at(-1).thresholdSec).toBe(8);
  expect(result.run.observations.length).toBe(210);
  expect(outbound).toEqual([]);
});

test("review controls expose percentages and keep keyboard focus after undo", async ({page}) => {
  await openBench(page);
  const score = page.getByRole("slider", {name:"Minimum score (percent)"});
  await expect(score).toHaveValue("35");
  await expect(score).toHaveAttribute("aria-valuetext", "35%");
  await score.press("ArrowRight");
  await expect(score).toHaveAttribute("aria-valuetext", "40%");
  await expect(page.locator("#rvPercent")).toHaveText("40%");
  await page.locator("#rvEvents .rv-event").first().press("Enter");
  const accept = page.locator("[data-verdict=Accepted]");
  const pending = page.locator("#rvPending");
  await accept.press("Enter");
  await expect(pending).toHaveAttribute("role", "status");
  await expect(pending).toHaveText("1 / 4 reviewed");
  await page.locator("#rvUndo").press("Enter");
  await expect(page.locator("#rvUndo")).toBeDisabled();
  await expect(accept).toBeFocused();
  await expect(pending).toHaveText("0 / 4 reviewed");
  await page.locator("#rvLibrary summary").click();
  expect(JSON.parse(await download(page, "#rvRecipe")).rule.confidence).toBe(0.4);
});

test("manual geometry rejects invalid bounds and replay restores the recipe", async ({page}) => {
  await openBench(page);
  await page.locator("#rvGeometry summary").click();
  await page.locator("#rvX").fill("90");
  await page.locator("#rvApplyZone").click();
  await expect(page.locator("#rvMessage")).toContainText("zone must fit");
  await page.locator("#rvX").fill("0");
  await page.locator("#rvWidth").fill("5");
  await page.locator("#rvApplyZone").click();
  await expect(page.locator("#rvRev")).toHaveText("Rule 2");
  await page.locator("#rvLibrary summary").click();
  await page.locator("#rvVersions button").last().click();
  await expect(page.locator("#rvCount")).toContainText("2 matched");
  await expect(page.locator("#rvRev")).toHaveText("Rule 3");
  await expect(page.locator("#rvWidth")).toHaveValue("30");
  const result = JSON.parse(await download(page, "#rvRecipe"));
  expect(result.rule.zone.x).toBe(0.25);
  expect(result.run).toBeUndefined();
});

test("small screens and dark mode retain readable review controls", async ({page}) => {
  await page.emulateMedia({colorScheme:"dark",reducedMotion:"reduce"});
  await page.setViewportSize({width:375,height:812});
  await openBench(page);
  await page.locator("#rvJump").click();
  await expect(page.locator("#tab-review")).toBeFocused();
  await expect(page.locator("#rvDetail")).toBeVisible();
  const actions = [["rvEnd", "rvSeek"], ["rvStart", "rvSeek"], ["rvPlay", "pauseButton"], ["rvDraw", "zoneButton"]];
  for (const [action, target] of actions) {
    await page.locator("#" + action).click();
    await expect(page.locator("#monitor")).toBeInViewport({ratio:0.95});
    await expect(page.locator("#" + target)).toBeFocused();
    if (action === "rvPlay") {
      await expect(page.locator("#pauseLabel")).toHaveText("Pause");
      await expect(page.locator("#rvPoint")).toHaveAttribute("aria-live", "off");
      await expect(page.locator("#videoTime")).toHaveAttribute("aria-live", "off");
      await page.locator("#pauseButton").click();
    }
  }
  await page.keyboard.press("Escape");
  await expect(page.locator("#zoneButton")).toHaveAttribute("aria-pressed", "false");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  await page.locator("#cameraToggle").click();
  await expect(page.locator("#reviewTimeline")).toBeHidden();
  await expect(page.locator(".stage video")).toHaveCount(1);
});

test("synthetic live review retains no pixels in the report and accounts for a paused tail", async ({page}) => {
  await page.goto("/?engine=fake&debug");
  await page.locator('[data-action="source.synthetic"]').click();
  await expect(page.locator("#runtimeLocation")).toContainText("Simulated");
  await page.locator("#rvClass").selectOption("cup");
  await page.locator("#rvRing").check();
  await page.locator("#rvLive").click();
  await expect(page.locator("#rvEvents .rv-event")).toHaveCount(1);
  await expect(page.locator("#rvPoint")).toHaveAttribute("aria-live", "off");
  await page.locator("#pauseButton").click();
  await page.waitForTimeout(750);
  await page.locator("#rvLive").click();
  await page.locator("#rvEvidence summary").click();
  const result = JSON.parse(await download(page, "#rvJSON"));
  expect(result.run.live).toBe(true);
  expect(result.run.simulated).toBe(true);
  expect(result.run.profile.skipped).toBeGreaterThanOrEqual(2);
  expect(result.events[0].status).toBe("review");
  expect(JSON.stringify(result)).not.toContain("data:image");
  await page.locator("#rvStill").click();
  await expect(page.locator("#rvPreview")).toBeVisible();
  await page.locator("#rvPreview button[value=cancel]").click();
  await page.locator("#cameraToggle").click();
  await expect(page.locator("#reviewTimeline")).toBeHidden();
});

test("re-encoded evidence is silent and requires a separate save", async ({page}) => {
  await openBench(page);
  await page.locator("#rvTo").fill("9");
  await page.locator("[data-verdict=Accepted]").click();
  await page.locator("#rvEvidence summary").click();
  test.skip(!await page.locator("#rvClip").isVisible(), "No canvas video encoder in this browser.");
  const downloads = [];
  page.on("download", item => downloads.push(item.suggestedFilename()));
  await page.locator("#rvClip").click();
  await expect(page.locator("#rvClipPreview [value=save]")).toBeEnabled({timeout:15000});
  await expect(page.locator("#rvClipPreview p")).toContainText("0:08.0 – 0:09.0");
  expect(downloads).toEqual([]);
  const clip = await download(page, "#rvClipPreview [value=save]");
  expect(clip.length).toBeGreaterThan(1000);
  expect(downloads).toHaveLength(1);
});

test("image queue, low confidence filter and keyboard panel switching", async ({page}) => {
  await page.goto("/?engine=fake&debug");
  await page.locator("#uploadDetect").setInputFiles(["static/samples/kitchen.jpg","static/samples/desk.jpg"]);
  await expect(page.locator("#imageReview")).toBeVisible();
  await expect(page.locator("#detectionList")).toContainText("cup");
  await page.locator("#confidenceRange").fill("0.25");
  await expect(page.locator("#detectionList")).toContainText("laptop");
  await page.locator("#confidenceRange").blur();
  await page.keyboard.press("6");
  await expect(page.locator("#panel-review")).toBeVisible();
  await page.keyboard.press("2");
  await expect(page.locator("#panel-studio")).toBeVisible();
});

test("deliberately saving an in-memory run retains notes and permits deletion", async ({page}) => {
  await openBench(page);
  await page.locator("#rvNote").fill("Saved by reviewer");
  await page.locator("[data-verdict=Accepted]").click();
  await page.locator("#rvEvidence summary").click();
  await page.locator("#rvKeep").click();
  await expect(page.locator("#rvMessage")).toContainText("Saved on this device");
  await expect(page.locator("#rvEvents")).toContainText("Saved by reviewer");
  await page.locator("#rvLibrary summary").click();
  await expect(page.locator("#rvSaved")).toContainText("210/210");
  page.once("dialog", d => d.accept());
  await page.locator("#rvSaved").getByText("Delete").click();
  await expect(page.locator("#rvSaved")).toContainText("No reviews saved");
  await expect(page.locator("#rvEvents")).toContainText("Saved by reviewer");
});

test("denied camera access and corrupt media leave a prepared review intact", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "mediaDevices", {
      value: { getUserMedia: () => Promise.reject(new DOMException("Permission denied", "NotAllowedError")) },
    });
  });
  await openBench(page);
  await page.locator("#rvNote").fill("Keep this finding");
  await page.locator("[data-verdict=Accepted]").click();
  const id = await page.evaluate(() => window.__rtd.state.frameReport.sampled.runId);
  await page.locator("#rvCamera").click();
  await expect(page.locator("#toasts")).toContainText("Camera access is blocked");
  await page.locator("#videoFile").setInputFiles({
    name: "truncated.mp4", mimeType: "video/mp4", buffer: Buffer.from("bad container"),
  });
  await expect(page.locator("#toasts")).toContainText("could not be decoded");
  await expect(page.locator("#rvEvents")).toContainText("Keep this finding");
  await page.locator("#rvEnd").click();
  await expect(page.locator("#rvPoint")).toContainText("0:14.4");
  expect(await page.evaluate(() => window.__rtd.state.frameReport.sampled.runId)).toBe(id);
});

test("a mismatched prepared clip fails closed and can be retried", async ({ page }) => {
  await page.goto("/?debug");
  await page.route("**/static/samples/bench.mp4", route =>
    route.fulfill({status:200, contentType:"video/mp4", body:"wrong file"}), {times:1});
  await page.locator("#openBench").click();
  await expect(page.locator("#toasts")).toContainText("Example video and index do not match");
  await expect(page.locator("#rvEvents .rv-event")).toHaveCount(0);
  await expect(page.locator("#openBench")).toBeEnabled();
  if (await page.evaluate(() => document.createElement("video").canPlayType('video/mp4; codecs="avc1.64001f"'))) {
    await page.locator("#openBench").click();
    await expect(page.locator("#rvCount")).toContainText("2 matched");
  }
});
