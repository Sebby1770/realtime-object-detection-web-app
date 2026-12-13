"""Run 30 warm example opens and 100 rendered rule changes with real Chromium."""

import argparse
import json
import math
import platform
import subprocess
import tempfile
from pathlib import Path

from playwright.sync_api import sync_playwright


def profile(series):
    ordered = sorted(series)
    return {
        "rawMs": series,
        "p50Ms": ordered[math.ceil(0.5 * len(series)) - 1],
        "p95Ms": ordered[math.ceil(0.95 * len(series)) - 1],
    }


parser = argparse.ArgumentParser()
parser.add_argument("index", type=Path)
parser.add_argument("video", type=Path)
parser.add_argument("--url", default="http://127.0.0.1:8000/")
args = parser.parse_args()
index = json.loads(args.index.read_text())
data = {"format": "realtime-detection/review@1", "run": index, "rules": [index["rule"]], "history": []}
with sync_playwright() as pw, tempfile.TemporaryDirectory() as tmp:
    browser = pw.chromium.launch(channel="chrome")
    page = browser.new_page(viewport={"width": 1440, "height": 970})
    failures = []
    page.on("pageerror", lambda e: failures.append(str(e)))
    page.goto(args.url + "?debug")
    page.wait_for_function("window.__rtd && !document.querySelector('#openBench').disabled")
    page.evaluate("""async () => {
      window.calls = 0;
      const {ENGINES} = await import('./static/engines/registry.js');
      for (const engine of ENGINES) engine.detect = () => { calls++; throw new Error("Unexpected inference"); };
    }""")
    opens = page.evaluate("""async () => {
      const durations = [];
      const paint = () => new Promise(resolve => requestAnimationFrame(resolve));
      for (let i=0;i<31;i++) {
        const start = performance.now();
        document.querySelector('#openBench').click();
        while (__rtd.state.frameReport?.sampled?.seq !== 40 || !__rtd.state.detections.length) {
          if (performance.now()-start > 6000) throw new Error("Example did not load at trial " + i);
          await paint();
        }
        await paint();
        durations.push(+(performance.now()-start).toFixed(2));
        document.querySelector('#cameraToggle').click();
        await paint();
        if (document.querySelector('.stage video:not(#video)')) throw new Error("Leaked video element");
      }
      return durations;
    }""")
    path = Path(tmp) / "review.json"
    path.write_text(json.dumps(data))
    page.click("#tab-review")
    page.click("#rvLibrary summary")
    page.set_input_files("#rvUpload", path)
    page.wait_for_selector("#rvRelink")
    page.set_input_files("#rvVideo", args.video)
    page.wait_for_selector(".rv-event")
    page.wait_for_function("window.__rtd.state.frameReport?.sampled")
    edits = page.evaluate("""async () => {
      const durations = [];
      const paint = () => new Promise(resolve => requestAnimationFrame(resolve));
      for (let i=0;i<100;i++) {
        const start = performance.now();
        document.querySelector(i%2?'#rvFive':'#rvEight').click();
        await paint();
        await paint();
        if (!document.querySelector('#rvCount').textContent.startsWith(i%2?'2 matched':'1 matched'))
          throw new Error("Unexpected count at trial " + i);
        durations.push(+(performance.now()-start).toFixed(2));
      }
      return durations;
    }""")
    calls = page.evaluate("window.calls")
    assert not failures and calls == 0, (failures, calls)
    print(
        json.dumps(
            {
                "browser": browser.version,
                "os": platform.platform(),
                "device": subprocess.getoutput("sysctl -n machdep.cpu.brand_string")
                if platform.system() == "Darwin"
                else platform.machine(),
                "method": (
                    "Loopback. Open to one frame after first correct overlay. "
                    "Edit to two animation callbacks including a paint opportunity."
                ),
                "preparedFirstOpenMs": opens[0],
                "preparedWarmOpen": profile(opens[1:]),
                "videoFingerprint": index["source"]["fingerprint"],
                "slots": index["total"],
                "analysisEngine": index["engineId"],
                "renderedRuleChange": profile(edits),
                "extraDetectorCalls": calls,
                "failures": failures,
            },
            indent=2,
        )
    )
    browser.close()
