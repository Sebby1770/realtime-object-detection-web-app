"""Test the actual review UI, media-free exports and relinking with Python Playwright."""

import argparse
import json
import tempfile
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[1]
BENCH = ROOT / "static/samples/bench.mp4"


def exercise(browser, url, destination, scan=False):
    page = browser.new_page(viewport={"width": 1440, "height": 970})
    page.set_default_timeout(12000)
    errors = []
    outbound = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.on("request", lambda request: outbound.append(request.url) if request.method != "GET" else None)
    page.goto(url + "?demo=bench&debug")
    page.wait_for_function("window.__rtd?.state.frameReport?.sampled?.seq === 40")
    assert page.locator(".rv-event").count() == 4
    assert "2 matched" in page.inner_text("#rvCount")
    assert "bottle" in page.inner_text("#rvPoint")
    page.evaluate("""async () => {
      window.calls = 0;
      const {ENGINES} = await import('./static/engines/registry.js');
      for (const engine of ENGINES) engine.detect = () => { calls++; throw new Error("Unexpected new detection"); };
    }""")
    page.click("#rvEnd")
    page.wait_for_function("window.__rtd.state.frameReport?.sampled?.seq === 72")
    page.focus("#rvSeek")
    page.keyboard.press("ArrowRight")
    page.wait_for_function("window.__rtd.state.frameReport?.sampled?.seq === 73")
    page.click("#rvStart")
    page.fill("#rvNote", "Timing verified <script>alert(1)</script>")
    page.fill("#rvFrom", "8.1")
    page.click("[data-verdict=Accepted]")
    page.click("[data-verdict=Rejected]")
    page.click("#rvUndo")
    assert "Accepted" in page.inner_text(".rv-event[aria-pressed=true]")
    page.click("#rvEight")
    page.wait_for_function("document.querySelector('#rvDiff').textContent.includes('0 scan calls')")
    assert "Removed 6.4 s" in page.inner_text("#rvDiff")
    assert "Earlier decisions" in page.inner_text("#rvDiff")
    assert "1 matched" in page.inner_text("#rvCount")
    page.locator(".rv-event").nth(2).click()
    page.click("[data-verdict=Unresolved]")
    page.click("#rvEvidence summary")
    results = {}
    for key in ["JSON", "HTML", "Ticket"]:
        with page.expect_download() as download:
            page.click("#rv" + key)
        path = destination / download.value.suggested_filename
        download.value.save_as(path)
        results[key] = path
    report = json.loads(results["JSON"].read_text())
    assert report["events"][2]["decision"]["status"] == "Unresolved"
    assert report["history"][2]["decision"]["startUs"] == 8100000
    assert "data:image/" not in results["JSON"].read_text()
    assert "<script>" not in results["HTML"].read_text()
    assert page.evaluate("window.calls") == 0 and not outbound
    page.click("#rvStill")
    assert page.locator("#rvPreview img").get_attribute("src").startswith("data:image/jpeg")
    page.click("#rvPreview button[value=cancel]")
    page.set_viewport_size({"width": 390, "height": 844})
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    page.close()

    second = browser.new_page()
    second.on("pageerror", lambda error: errors.append(str(error)))
    second.goto(url + "?debug")
    second.click("#tab-review")
    second.click("#rvLibrary summary")
    second.set_input_files("#rvUpload", results["JSON"])
    second.wait_for_selector("#rvRelink")
    second.set_input_files("#rvVideo", BENCH.with_suffix(".json"))
    second.wait_for_function("document.querySelector('#rvMessage').textContent.includes('mismatch')")
    second.set_input_files("#rvVideo", BENCH)
    second.wait_for_selector(".rv-event")
    assert "Unresolved" in second.inner_text("#rvEvents")
    assert second.input_value("#rvLimit") == "8"
    if scan:
        second.once("dialog", lambda dialog: dialog.accept())
        second.locator("#rvScanOptions summary").click()
        second.check("#rvPersist")
        second.click("#rvScan")
        second.wait_for_function(
            "document.querySelector('#rvProgress').value >= 10 || document.querySelector('#rvCancel').hidden",
            timeout=90000,
        )
        assert second.locator("#rvCancel").is_visible(), second.inner_text("#rvMessage")
        second.click("#rvCancel")
        # The hidden Scan button already says Resume during a partial run.
        # Wait until cancellation has committed its final IndexedDB transaction.
        expect(second.locator("#rvMessage")).to_contain_text("Paused.", timeout=15000)
        expect(second.locator("#rvScan")).to_be_visible()
        expect(second.locator("#rvScan")).to_have_text("Resume scan")
        expect(second.locator("#rvSaved")).to_contain_text("bench.mp4")
        checkpoint = second.locator("#rvSaved p").inner_text()
        second.reload()
        second.click("#tab-review")
        second.click("#rvLibrary summary")
        expect(second.locator("#rvSaved p")).to_have_text(checkpoint)
        second.get_by_text("Reopen", exact=True).click()
        second.wait_for_selector("#rvRelink")
        second.set_input_files("#rvVideo", BENCH)
        expect(second.locator("#rvScan")).to_have_text("Resume scan")
        expect(second.locator("#rvPersist")).to_be_checked()
        assert second.input_value("#rvLimit") == "8"
        second.click("#rvScan")
        expect(second.locator("#rvCancel")).to_be_hidden(timeout=90000)
        assert "Scan complete" in second.inner_text("#rvMessage"), second.inner_text("#rvMessage")
        expect(second.locator("#rvSaved p")).to_contain_text("210/210")
        assert "184/210" in second.inner_text("#rvStats")
        assert "1 matched" in second.inner_text("#rvCount")
        second.once("dialog", lambda dialog: dialog.accept())
        second.get_by_text("Delete", exact=True).click()
        expect(second.locator("#rvSaved")).to_contain_text("No reviews")
    assert not errors, errors
    second.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--browser", choices=["chrome", "webkit", "chromium"], default="chrome")
    parser.add_argument("--url", default="http://127.0.0.1:8000/")
    parser.add_argument("--scan", action="store_true", help="Download the real model, cancel and resume indexing.")
    options = parser.parse_args()
    with sync_playwright() as pw, tempfile.TemporaryDirectory() as folder:
        instance = (
            pw.chromium.launch(channel="chrome")
            if options.browser == "chrome"
            else getattr(pw, options.browser).launch()
        )
        exercise(instance, options.url, Path(folder), options.scan)
        instance.close()
    print("Review acceptance passed", options.browser, "including fresh scan" if options.scan else "prepared replay")
