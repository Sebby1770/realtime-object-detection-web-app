"""Exercise the exact static release layout on a throwaway loopback port."""

import argparse
import csv
import functools
import hashlib
import json
import shutil
import struct
import tempfile
import threading
import zipfile
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from playwright.sync_api import expect, sync_playwright
from review_acceptance import ROOT, exercise


class Server(ThreadingHTTPServer):
    request_queue_size = 128


class QuietHandler(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


def verify_gallery(page):
    model = page.evaluate('async () => (await import("./static/offline-assets.js")).LITE0_SHA256')
    scenes = [
        ("coast", "Coast", 4),
        ("desk", "Workspace", 7),
        ("street", "Cyclist", 6),
        ("kitchen", "Kitchen", 6),
        ("boulevard", "Boulevard", 3),
    ]
    for key, name, count in scenes:
        photo = ROOT / f"static/samples/{key}.jpg"
        preview = json.loads(photo.with_suffix(".json").read_bytes())
        assert preview["sha256"] == hashlib.sha256(photo.read_bytes()).hexdigest()
        assert preview["modelHash"] == model
        page.locator(f'[data-sample="{key}"]').click()
        expect(page.locator("#sampleName")).to_have_text(name)
        expect(page.locator("#osdObjects")).to_have_text(str(count))


def verify_gallery_search(page):
    page.locator("#openSearch").click()
    expect(page.locator("#searchDialog")).to_be_visible()
    cards = page.locator("#findCards > button")
    expect(cards).to_have_count(5)
    expect(cards.first).to_contain_text("Coast")
    page.locator('[aria-label="Include bicycle"]').click()
    expect(cards).to_have_count(2)
    page.locator('[aria-label="Exclude dog"]').click()
    expect(cards).to_have_count(1)
    expect(cards).to_contain_text("Cyclist")
    page.locator("#findReset").click()
    expect(cards).to_have_count(5)
    page.locator("#findCount").select_option("2")
    # Two keyboards in Workspace and two traffic lights in Cyclist.
    expect(cards).to_have_count(2)
    expect(cards.filter(has_text="Workspace")).to_have_count(1)
    cards.filter(has_text="Cyclist").click()
    expect(page.locator("#searchDialog")).to_be_hidden()
    expect(page.locator("#sampleName")).to_have_text("Cyclist")
    expect(page.locator("#osdObjects")).to_have_text("6")


def download_search(page, selector):
    with page.expect_download() as download:
        page.locator(selector).click()
    return download.value.path().read_text(encoding="utf-8-sig")


def verify_video_search(page):
    page.locator("#openSearch").click()
    expect(page.locator("#searchDialog")).to_be_visible()
    term = page.locator("#findTerm")
    term.fill("bottle")
    term.press("Enter")
    cards = page.locator("#findCards > button")
    expect(cards).to_have_count(2)

    # Neither export should bridge the obscured portion of the Bench example.
    rows = list(csv.DictReader(download_search(page, "#findCSV").splitlines()))
    assert [(row["include"], row["best_sample"], row["samples"]) for row in rows] == [
        ("bottle", "86", "97"), ("bottle", "144", "87")
    ]
    captions = download_search(page, "#findVTT")
    assert captions.startswith("WEBVTT\n\n")
    assert captions.count("× bottle") == 2
    assert [line for line in captions.splitlines() if "-->" in line] == [
        "00:00:00.000 --> 00:00:19.400", "00:00:24.600 --> 00:00:42.000"
    ]

    cards.first.click()
    expect(page.locator("#searchDialog")).to_be_hidden()
    expect(page.locator("#rvMatches")).to_be_visible()
    expect(page.locator("#rvHitNumber")).to_have_text("1 / 2")
    expect(page.locator("#rvSeek")).to_have_value("85")
    page.locator("#rvNextHit").click()
    expect(page.locator("#rvHitNumber")).to_have_text("2 / 2")
    expect(page.locator("#rvSeek")).to_have_value("143")
    page.locator("#rvPlayHits").click()
    expect(page.locator("#rvPlayHits")).to_have_text("Pause matches")
    # Playback starts at the beginning of the interval, before the best sample.
    page.wait_for_function("""() => {
      const seq = +document.querySelector('#rvSeek').value;
      return seq > 123 && seq < 143;
    }""")
    page.locator("#rvClearHits").click()
    expect(page.locator("#rvMatches")).to_be_hidden()


def download_png(page, name):
    with page.expect_download() as download:
        page.get_by_role("button", name=name, exact=True).click()
    png = download.value.path().read_bytes()
    assert png.startswith(b"\x89PNG\r\n\x1a\n")
    return struct.unpack_from(">II", png, 16)  # IHDR width and height


def verify_labels(page):
    queue = page.locator("#labelSuggestions button")
    expect(queue).to_have_count(5)
    expect(queue.first).to_contain_text("truck")
    queue.first.click()
    expect(page.locator("#labName")).to_have_text("Coast")
    expect(page.locator("#labLabel")).to_have_value("truck")
    page.locator("#labLabel").fill("camper")
    page.locator("#labLabel").press("Enter")
    page.locator("#labReview").click()
    page.locator("#labExport").click()
    assert download_png(page, "Download annotated PNG") == (1672, 941)
    page.locator("#labPixels").check()
    with page.expect_download() as download:
        page.locator("#labZip").click()
    with zipfile.ZipFile(download.value.path()) as bundle:
        assert bundle.testzip() is None
        data = json.loads(bundle.read("annotations/instances.json"))
        assert len(data["images"]) == 1
        assert bundle.read(data["images"][0]["file_name"]).startswith(b"\xff\xd8")
        assert len(bundle.read("labels/image-0001.txt").splitlines()) == 4
        names = [c["name"] for c in data["categories"]]
        assert "camper" in names and "truck" not in names
    page.locator("#labDismiss").click()
    page.locator("#labClose").click()
    expect(page.locator("#labelSummary")).to_contain_text("1 / 5")
    expect(queue.last).to_contain_text("camper")
    page.locator("#labelSummary").click()
    expect(page.locator("#labScorecard")).to_be_visible()
    report = json.loads(download_search(page, "#qaExport"))
    assert (report["reviewed"], report["tp"], report["fp"], report["fn"]) == (1, 3, 1, 1)
    page.locator("#labClose").click()
    # Human annotations have no effect on the detector or its search results.
    expect(page.locator("#detectionList")).to_contain_text("truck")


def verify_crop(page):
    car = page.locator("#detectionList .object-row").first
    expect(car).to_contain_text("91%")
    car.click()
    expect(car).to_have_attribute("aria-pressed", "true")
    expect(page.locator("#objectDetail")).to_contain_text("899 × 347 px")
    assert download_png(page, "Save crop") == (899, 347)
    page.get_by_role("button", name="Pin to collection", exact=True).click()
    expect(page.locator("#collectionCount")).to_have_text("1")
    car.press("Escape")
    expect(car).to_have_attribute("aria-pressed", "false")
    page.locator("#collectionButton").click()
    expect(page.locator(".pin-card")).to_contain_text("Car")
    download_png(page, "Download contact sheet")
    page.get_by_role("button", name="Close collection").click()


def verify_tour(page):
    page.emulate_media(reduced_motion="reduce")
    page.locator("#tourButton").click()
    tour = page.locator("#objectTour")
    expect(tour).to_be_visible()
    expect(page.locator("#tourLabel")).to_have_text("car")
    expect(page.locator("#tourPlay")).to_have_accessible_name("Play tour")
    page.keyboard.press("ArrowLeft")
    expect(page.locator("#tourLabel")).to_have_text("dog")
    expect(page.locator("#tourDimensions")).to_have_text("233 × 145 px")
    page.locator("#tourPin").click()
    expect(page.locator("#collectionCount")).to_have_text("2")
    page.keyboard.press("Escape")
    expect(tour).to_be_hidden()
    expect(page.locator("#tourButton")).to_be_focused()
    page.emulate_media(reduced_motion="no-preference")


def verify_preview(page, url):
    page.goto(url)
    expect(page.locator("#sampleName")).to_have_text("Coast")
    expect(page.locator("#osdObjects")).to_have_text("4")
    expect(page.locator("#runtimeLocation")).to_have_text("Browser engine")
    verify_labels(page)
    verify_gallery_search(page)
    verify_gallery(page)
    verify_crop(page)
    verify_tour(page)
    compare = page.locator("#compareButton")
    overlay = page.locator("#previewOverlay")
    compare.click()
    slider = page.get_by_role("slider", name="Compare original and detections")
    slider.press("Shift+ArrowRight")
    assert "60%" in overlay.evaluate("canvas => canvas.style.clipPath")
    slider.press("Escape")
    expect(overlay).to_have_css("clip-path", "none")
    page.locator("#quickLabels").click()
    expect(page.locator("#labelToggle")).not_to_be_checked()
    page.locator("#quickLabels").click()
    page.locator("#confidenceRange").fill("0.9")
    expect(page.locator("#osdObjects")).to_have_text("1")
    with page.expect_download() as download:
        page.locator("#frameExport").click()
    result = json.loads(download.value.path().read_bytes())
    digest = hashlib.sha256((ROOT / "static/samples/boulevard.jpg").read_bytes()).hexdigest()
    assert result["prepared"] and result["sha256"] == digest
    assert [row["label"] for row in result["detections"]] == ["car"]
    page.locator("#panel-detect summary").filter(has_text="Overlay").click()
    page.locator("#detectionList .object-row").click()
    expect(page.locator("#objectDetail canvas")).to_be_visible()
    compare.click()
    expect(slider).to_be_visible()
    page.locator("#privacyToggle").check(force=True)
    expect(compare).to_be_disabled()
    expect(page.locator("#tourButton")).to_be_hidden()
    expect(overlay).to_have_css("clip-path", "none")
    expect(page.locator("#collectionCount")).to_have_text("0")
    expect(page.locator(".pin-object, #detectionList canvas, #objectDetail canvas, .pin-card canvas")).to_have_count(0)
    # The person is below the threshold now. Redaction still covers the centre of the box.
    assert overlay.evaluate("""canvas => {
      const ctx = canvas.getContext("2d");
      return ctx.getImageData(canvas.width * .13, canvas.height * .55, 1, 1).data[3] === 255;
    }""")
    page.locator("#privacyToggle").uncheck(force=True)
    page.locator("#confidenceRange").fill("0.35")
    page.set_viewport_size({"width": 375, "height": 812})
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    page.set_viewport_size({"width": 1280, "height": 900})


def verify_learning(page, url):
    """Train from bundled features and round-trip the classifier without fetching an encoder."""
    loc = page.locator
    page.goto(url + "?learn=demo")
    lab = loc("#modelLab")
    expect(lab).to_be_visible()
    expect(loc("#mlExport")).to_be_enabled(timeout=20000)
    expect(loc("#mlSplit")).to_have_text("120 training · 30 held out")
    expect(loc("#mlEpoch")).to_have_text("Epoch 50 / 50")
    expect(loc("#mlAccuracy")).to_have_text("70%")
    loc("#mlMetric").select_option("Accuracy")
    expect(loc("#mlChart .ml-curve-key .ml-test b")).to_have_text("70%")

    loc('[data-ml-view="evaluate"]').click()
    expect(loc("#mlCorrect")).to_have_text("21 / 30 correct")
    loc("#mlSubset").select_option("wrong")
    expect(loc("#mlShelfTitle")).to_contain_text("of 9")
    expect(loc("#mlRole")).to_have_text("Held out")
    expect(loc("#mlVerdict")).to_have_attribute("data-state", "wrong")
    loc("#mlMatrix").get_by_role("button", name="rose predicted as sunflower").click()
    expect(loc("#mlImages button")).to_have_count(2)
    expect(loc("#mlTruth")).to_have_text("rose")
    expect(loc('#mlScores [data-top="true"] span')).to_have_text("sunflower")
    expect(loc("#mlNeighbors button")).to_have_count(4)
    viewport = page.viewport_size
    try:
        for width in (390, 320):
            page.set_viewport_size({"width": width, "height": 844})
            # The wide matrix can scroll inside its panel, never the whole dialog.
            assert lab.evaluate("d => d.scrollWidth <= d.clientWidth && d.offsetWidth <= innerWidth"), width
    finally:
        page.set_viewport_size(viewport)

    loc("#mlExport").click()
    weights = download_search(page, "#mlSaveModel")
    model = json.loads(weights)
    report = json.loads(download_search(page, "#mlSaveReport"))
    reference = json.loads((ROOT / "docs/flower-benchmark.json").read_bytes())
    assert model["labels"] == report["labels"] == reference["dataset"]["labels"]
    assert model["encoder"] == report["encoder"] == reference["options"]["encoder"]
    assert len(model["weights"]) == 5 and all(len(row) == 1024 for row in model["weights"])
    assert report["test"]["confusion"] == reference["defaultSplit"]["confusion"]
    assert report["settings"] == {"seed": 42, "holdout": 0.2, "epochs": 50}
    assert len(report["history"]) == 50
    assert report["history"][-1]["testAccuracy"] == report["test"]["accuracy"] == 0.7
    loc("#mlCancelSave").click()

    with page.expect_file_chooser() as chooser:
        loc("#mlImport").click()
    chooser.value.set_files({"name": "model.json", "mimeType": "application/json", "buffer": weights.encode()})
    expect(loc("#mlDataset")).to_have_value("loaded")
    expect(loc("#mlTry")).to_be_visible()
    expect(loc("#mlPhoto")).to_be_enabled()
    expect(loc('[data-ml-view="evaluate"]')).to_be_disabled()
    expect(loc("#mlMatches")).to_be_hidden()
    loc("#mlClose").click()
    expect(lab).to_be_hidden()


def verify_atlas(page, url):
    """Search with local vectors, undo feedback, export results and train on the marked images."""
    loc = page.locator
    page.goto(url + "?atlas=flowers")
    atlas = loc("#imageAtlas")
    cards = loc("#atResults .at-result")
    votes = loc("#atVotes button")
    expect(atlas).to_be_visible()
    expect(loc("#atCount")).to_have_text("150 images", timeout=20000)
    expect(loc("#atRange")).to_have_text("1–6 / 149")
    expect(loc("#atShare")).to_be_enabled()
    expect(loc("#atMap")).to_be_visible()
    loc("#atPlus").click()
    expect(loc("#atMinus")).to_be_enabled()
    loc("#atFit").click()
    expect(loc("#atScale")).to_have_text("1.0×")

    def ranking():
        return cards.evaluate_all("items => items.map(item => item.title)")

    initial = ranking()
    loc("#atResults .at-positive").first.click()
    expect(votes).to_have_count(1)
    expect(loc("#atRange")).to_have_text("1–6 / 148")
    positive = ranking()
    assert positive != initial
    loc("#atResults .at-negative").first.click()
    expect(votes).to_have_count(2)
    expect(loc("#atRange")).to_have_text("1–6 / 147")
    assert ranking() != positive
    loc("#atUndo").click()
    expect(votes).to_have_count(1)
    assert ranking() == positive
    loc("#atResults .at-negative").first.click()
    loc("#atMix").press("End")
    expect(loc("#atMixLabel")).to_have_text("100% colour")

    loc("#atExport").click()
    rows = list(csv.DictReader(download_search(page, "#atCsv").splitlines()))
    assert len(rows) == len({row["dataset_id"] for row in rows}) == 150
    assert [r["role"] for r in rows[:3]] == ["reference", "positive", "negative"]
    results = rows[3:]
    assert [int(r["rank"]) for r in results] == list(range(1, 148))
    assert all(r["colour_weight"] == "1" and r["similarity"] == r["colour_similarity"] for r in results)
    scores = [float(row["similarity"]) for row in results]
    assert scores == sorted(scores, reverse=True)
    loc("#atExport").click()
    assert download_png(page, "Download contact sheet · PNG") == (1540, 852)

    viewport = page.viewport_size
    try:
        for width in (390, 320):
            page.set_viewport_size({"width": width, "height": 844})
            expect(cards).to_have_count(3)
            assert atlas.evaluate("d => d.scrollWidth <= d.clientWidth && d.offsetWidth <= innerWidth"), width
        loc("#atRankTab").click()
        expect(cards).to_have_count(12)
        loc("#atNext").click()
        expect(loc("#atRange")).to_have_text("13–24 / 147")
        loc("#atMapTab").click()
    finally:
        page.set_viewport_size(viewport)

    loc("#atReset").click()
    expect(votes).to_have_count(0)
    expect(cards).to_have_count(6)
    assert ranking() == initial
    loc("#atDataset").select_option("earth")
    expect(loc("#atCount")).to_have_text("240 images", timeout=20000)
    expect(loc("#atRange")).to_have_text("1–6 / 239")
    expect(loc("#atCredit")).to_contain_text("EuroSAT")
    loc("#atClose").click()

    page.goto(url + "?learn=earth")
    expect(loc("#mlExport")).to_be_enabled(timeout=20000)
    expect(loc("#mlDataset")).to_have_value("earth")
    expect(loc("#mlSplit")).to_have_text("190 training · 50 held out")
    expect(loc("#mlAccuracy")).to_have_text("88%")
    loc('[data-ml-view="evaluate"]').click()
    expect(loc("#mlCorrect")).to_have_text("44 / 50 correct")
    loc("#mlClose").click()

    # Three similar and two dissimilar choices. The reference joins the similar group.
    page.goto(url + "?atlas=flowers#i=127&c=0&yes=128%2C125%2C131&no=7%2C64")
    expect(votes).to_have_count(5, timeout=20000)
    expect(loc("#atName")).to_have_text("tulip")
    expect(loc("#atRange")).to_have_text("1–6 / 144")
    assert loc("#atResults .at-label").all_text_contents()[:5] == ["tulip"] * 5
    loc("#atCompareTab").click()
    expect(loc("#atImpact")).to_have_text("1 → 5 of 5 share the reference label")
    expect(loc("#atComparison .at-hit")).to_have_count(6)
    page.goto(url + "?atlas=flowers#i=107&c=0&yes=113%2C91%2C101%2C98&no=147&view=compare")
    expect(loc("#atImpact")).to_have_text("3 → 1 of 5 share the reference label")
    page.goto(url + "?atlas=flowers#i=127&c=0&yes=128%2C125%2C131&no=7%2C64&view=compare")
    expect(loc("#atImpact")).to_have_text("1 → 5 of 5 share the reference label")
    loc("#atTeach").click()
    expect(loc("#atTrainingSummary")).to_contain_text("4 Match and 2 Other")
    loc("#atUseVotes").click()
    expect(loc("#mlDataset")).to_have_value("picks")
    expect(loc("#mlSplit")).to_have_text("4 training · 2 held out")
    loc("#mlTrain").click()
    expect(loc("#mlExport")).to_be_enabled(timeout=20000)
    expect(loc("#mlEpoch")).to_have_text("Epoch 50 / 50")
    loc("#mlClose").click()
    expect(votes).to_have_count(5)
    loc("#atClose").click()
    expect(loc('#mlDataset option[value="picks"]')).to_have_count(0)


def verify_motion(page, url):
    """Validate the released player, real exports and example navigation without a model download."""
    loc = page.locator
    page.goto(url + "?motion=junction#frame=60")
    expect(loc("#flowTotal")).to_have_text("40")
    expect(loc("#flowA")).to_have_text("20")
    expect(loc("#flowB")).to_have_text("20")
    expect(loc("#flowSeek")).to_have_value("60")
    expect(loc("#flowPlay")).to_be_focused()
    page.keyboard.press("ArrowRight")
    expect(loc("#flowSeek")).to_have_value("61")

    # Shorten the line to the four road lanes so walkers no longer count.
    loc("#flowDraw").click()
    box = loc("#flowSurface").bounding_box()
    for fraction in (0.25, 0.75):
        page.mouse.click(box["x"] + box["width"] / 2, box["y"] + box["height"] * fraction)
    expect(loc("#flowTotal")).to_have_text("32")
    loc("#flowExport").click()
    report = json.loads(download_search(page, "#flowJSON"))
    assert report["simulated"] and report["totals"]["crossings"] == 32
    assert report["coverage"]["usable"] == 300
    rows = list(csv.DictReader(download_search(page, "#flowCSV").splitlines()))
    assert len(rows) == 32 and all(row["label"] != "person" for row in rows)
    html = download_search(page, "#flowReport")
    assert "<svg" in html and "<script" not in html and "Junction" in html
    loc("#flowDismiss").click()
    loc("#flowReset").click()
    loc("#flowLabel").select_option("bus")
    expect(loc("#flowTotal")).to_have_text("2")
    loc("#flowDirection").select_option("A")
    expect(loc("#flowList button")).to_have_count(1)
    loc("#flowList button").first.click()
    seq = loc("#flowSeek").input_value()
    loc("#flowSpeed").select_option("4")
    loc("#flowReplay").click()
    expect(loc("#flowPlay")).to_have_attribute("aria-label", "Play")
    expect(loc("#flowSeek")).to_have_value(seq)
    loc("#flowOut").click()
    expect(loc("#flowWindow")).to_have_text("Selection")
    loc("#flowClear").click()
    for mode in ["paths", "density", "tracks"]:
        button = loc(f'[data-layer="{mode}"]')
        button.click()
        expect(button).to_have_attribute("aria-pressed", "true")
    with page.expect_download() as image:
        loc("#flowStill").click()
    assert struct.unpack(">II", image.value.path().read_bytes()[16:24]) == (1280, 720)

    # A different fragment may navigate within the existing document.
    page.goto(url + "?motion=junction#object=car&frame=10&layer=density")
    expect(loc("#flowTotal")).to_have_text("27")
    expect(loc("#flowSeek")).to_have_value("10")
    expect(loc('[data-layer="density"]')).to_have_attribute("aria-pressed", "true")
    for width in [320, 390, 760]:
        page.set_viewport_size({"width": width, "height": 844})
        assert loc("#motionLab").evaluate("d=>d.scrollWidth <= d.clientWidth")
    page.set_viewport_size({"width": 1280, "height": 900})
    loc("#flowSource").select_option("bench")
    expect(loc("#flowLabel")).to_have_value("bottle")
    expect(loc("#flowTotal")).to_have_text("8")
    expect(loc("#flowNote")).to_contain_text("184/210")
    loc("#flowNext").click()
    expect(loc("#flowSeek")).to_have_value("9")
    loc("#flowClose").click()
    expect(loc("#motionLab")).to_be_hidden()


def verify_motion_index(page):
    """Reusing Review data should leave the main player exactly where the user left it."""
    loc = page.locator
    expect(loc("#rvSeek")).to_have_value("40")
    loc("#rvMotion").click()
    expect(loc("#flowSource")).to_have_value("current")
    expect(loc("#flowShare")).to_be_hidden()
    expect(loc("#flowTotal")).to_have_text("16")
    loc("#flowNext").click()
    loc("#flowClose").click()
    expect(loc("#rvSeek")).to_have_value("40")



def verify(browser, url):
    page = browser.new_page()
    bad = []
    page.on("pageerror", lambda exc: bad.append(str(exc)))
    def check_response(response):
        # A static origin has no optional FastAPI capability endpoint.
        if response.url == url + "health" and response.status == 404:
            return
        if response.status >= 400:
            bad.append((response.url, response.status))

    page.on("response", check_response)
    page.on("request", lambda r: bad.append(r.url) if r.url.startswith("http") and not r.url.startswith(url) else None)
    verify_preview(page, url)
    verify_learning(page, url)
    verify_atlas(page, url)
    verify_motion(page, url)
    page.goto(url + "?demo=bench")
    page.wait_for_selector("#rvEvents .rv-match")
    verify_motion_index(page)
    verify_video_search(page)
    result = page.evaluate("""async () => {
      const manifest = await (await fetch("./static/offline-manifest.json")).json();
      for (const entry of manifest.assets) {
        const response = await fetch(entry.url, {cache:"no-store"});
        const bytes = await response.arrayBuffer();
        const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
        const hex = Array.from(hash, n => n.toString(16).padStart(2,"0")).join("");
        if (!response.ok || bytes.byteLength !== entry.bytes || hex !== entry.sha256) {
          throw new Error("Wrong release asset " + entry.url);
        }
      }
      const module = document.querySelector('script[src*="static/app.js"]');
      return {shell:manifest.version, assets:manifest.assets.length, version:new URL(module.src).searchParams.get("v")};
    }""")
    assert not bad, bad
    assert result["version"] == json.loads((ROOT / "package.json").read_text())["version"]
    assert result["shell"] == json.loads((ROOT / "static/offline-manifest.json").read_text())["version"]
    assert "2 matched" in page.inner_text("#rvCount")
    page.close()
    print(json.dumps(result), flush=True)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--browser", choices=["chrome", "webkit", "firefox"], default="chrome")
    parser.add_argument("--scan", action="store_true", help="Also scan the file with a fresh model download")
    options = parser.parse_args()
    with tempfile.TemporaryDirectory() as folder, sync_playwright() as pw:
        prefix = "realtime-object-detection-web-app"
        site = Path(folder) / "site" / prefix
        shutil.copytree(ROOT / "static", site / "static")
        for item in ["index.html", "favicon.svg", "sw.js", "LICENSE", ".nojekyll"]:
            shutil.copy(ROOT / item, site / item)
        handler = functools.partial(QuietHandler, directory=str(site.parent))
        with Server(("127.0.0.1", 0), handler) as http:
            threading.Thread(target=http.serve_forever, daemon=True).start()
            try:
                browser = pw.chromium.launch(channel="chrome") if options.browser == "chrome" else (
                    getattr(pw, options.browser).launch()
                )
                url = f"http://127.0.0.1:{http.server_port}/{prefix}/"
                verify(browser, url)
                exercise(browser, url, Path(folder), scan=options.scan)
                browser.close()
            finally:
                http.shutdown()
    print("Verified staged release and review in", options.browser)


if __name__ == "__main__":
    main()
