"""Exercise real detection in Chromium with a synthetic camera. Requires Python Playwright."""

import argparse
import json
import time

from playwright.sync_api import sync_playwright

parser = argparse.ArgumentParser()
parser.add_argument("--url", default="http://127.0.0.1:8000/")
parser.add_argument("--seconds", type=int, default=1800)
parser.add_argument("--channel", default="chrome")
args = parser.parse_args()
with sync_playwright() as playwright:
    browser = playwright.chromium.launch(
        channel=args.channel,
        args=[
            "--use-fake-device-for-media-stream",
            "--use-fake-ui-for-media-stream",
            "--enable-precise-memory-info",
        ],
    )
    page = browser.new_page()
    failures = []
    page.on("pageerror", lambda exc: failures.append(str(exc)))
    page.goto(args.url + "?debug")
    page.evaluate("""() => {
        window.longTasks = {count:0,maxMs:0};
        new PerformanceObserver(list => {
          for (const task of list.getEntries()) {
            longTasks.count++;
            longTasks.maxMs = Math.max(task.duration, longTasks.maxMs);
          }
        }).observe({type:"longtask"});
    }""")
    page.click("#cameraToggle")
    page.wait_for_function("window.__rtd?.state.frameReport?.sampled", timeout=90000)
    page.click("#rvLive")
    started = time.monotonic()
    while time.monotonic() - started < args.seconds:
        page.wait_for_timeout(1000 * min(30, args.seconds))
        values = page.evaluate("""() => ({
          heap:performance.memory.usedJSHeapSize, longTasks, fps:__rtd.state.fps,
          id:__rtd.state.frameReport.sampled.id, engine:__rtd.state.engineId,
          samples:document.querySelector('#rvStats').textContent
        })""")
        print(json.dumps(dict(elapsed=round(time.monotonic() - started, 2), **values)), flush=True)
        if page.locator("#rvLive").text_content() == "Start live review" and time.monotonic() - started < args.seconds:
            page.once("dialog", lambda d: d.accept())
            page.click("#rvLive")
    page.evaluate("window.tracks = __rtd.state.stream.getTracks()")
    page.click("#cameraToggle")
    assert page.evaluate("tracks.every(t=>t.readyState==='ended') && !__rtd.state.source")
    assert not failures, failures
    browser.close()
