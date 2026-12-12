"""Render the synthetic motion fixture and (optionally) index it with the browser detector."""

import argparse
import hashlib
import json
import platform
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SAMPLES = ROOT / "static" / "samples"
LABELS = json.loads((ROOT / "tests" / "fixtures" / "bench-labels.json").read_text())
FPS = 25


def frame(us):
    return us * FPS // 1_000_000


def render(path, long=False):
    # Each pan fits between adjacent 5 Hz samples. The box centre is outside
    # the zone at rest and well inside at the two labelled endpoints.
    step = FPS // LABELS["rule"]["sampleHz"]
    windows = []
    for cycle in LABELS["cycles"]:
        first, last = frame(cycle["startUs"]), frame(cycle["endUs"])
        windows.append(f"clip((n-{first - step})/{step},0,1)*clip(({last + step}-n)/{step},0,1)")
    gap = LABELS["obstruction"]
    filters = [
        f"crop=840:640:'(iw-ow)*(1-({'+'.join(windows)}))':0",
        "drawbox=x=0:y=0:w=iw:h=ih:color=black:t=fill:"
        f"enable='between(n,{frame(gap['startUs'])},{frame(gap['endUs']) - 1})'",
    ]
    if long:
        # Force square pixels and apply the blackout after padding so the
        # letterbox and the camera image use the same black level.
        filters[1:1] = ["scale=-2:720", "pad=1280:720:(ow-iw)/2:0", "setsar=1", "format=yuv420p"]
    subprocess.run(
        [
            "ffmpeg", "-hide_banner", "-loglevel", "error", "-y",
            "-loop", "1", "-framerate", str(FPS), "-i", str(SAMPLES / "kitchen.jpg"),
            "-t", "600" if long else "42", "-vf", ",".join(filters),
            "-an", "-c:v", "libx264", "-crf", "20", "-preset", "fast",
            "-threads", "1", "-g", str(FPS * 2), "-pix_fmt", "yuv420p",
            "-movflags", "+faststart", str(path),
        ],
        check=True,
    )


def index(long_clip=None, save_run=None):
    from playwright.sync_api import sync_playwright

    # A fresh context prevents a previous version of a service worker or
    # cached fixture from supplying the data for a new benchmark.
    with subprocess.Popen(
        [sys.executable, "-S", "-m", "app", "--browser", "--port", "0"],
        cwd=ROOT, stdout=subprocess.PIPE, text=True,
    ) as server:
        try:
            url = server.stdout.readline().strip().split()[-1]
            with sync_playwright() as pw:
                browser = pw.chromium.launch(channel="chrome")
                page = browser.new_page(service_workers="block")
                page.goto(url + "/static/samples/kitchen.jpg")
                page.evaluate("""() => {
                  const input = document.createElement("input");
                  input.type = "file";
                  document.body.append(input);
                }""")
                clip = long_clip or SAMPLES / "bench.mp4"
                page.locator("input").set_input_files(clip)
                run = page.evaluate(
                    """async ([rule, benchmark, saveRun]) => {
                      const { scanVideo } = await import("/static/review/indexer.js");
                      const { evaluateRule } = await import("/static/review/rules.js");
                      const { LITE0_SHA256, TASKS_VERSION } = await import("/static/offline-assets.js");
                      const file = document.querySelector("input").files[0];
                      const run = await scanVideo({ file, engineId: "efficientdet-lite0",
                        fps: rule.sampleHz, width: 640, floor: 0.05, useWorker: true });
                      const options = { ...rule, runId: run.id, width: run.width, height: run.height,
                        total: run.total, durationUs: run.durationUs };
                      const results = evaluateRule(run.observations, options);
                      if (benchmark) {
                        const { observations, ...manifest } = run;
                        const editsMs = [], matchCounts = [];
                        const before = run.profile.detectorCalls;
                        for (let i = 0; i < 100; i++) {
                          const start = performance.now();
                          const events = evaluateRule(observations,
                            { ...options, thresholdSec: i % 2 ? 5 : 8, revision: i + 2 });
                          editsMs.push(performance.now() - start);
                          matchCounts.push(events.filter(e => e.status === "match").length);
                        }
                        const sorted = editsMs.toSorted((a,b) => a - b);
                        return { ...manifest, observations: saveRun ? observations : undefined, rule,
                          fixture: { kind: "Synthetic padded 720p camera pan", results },
                          evaluator: { editsMs, matchCounts, p50Ms: sorted[49], p95Ms: sorted[94],
                            additionalDetectorCalls: run.profile.detectorCalls - before },
                          slotsMs: observations.map(s => Number(s.elapsedMs.toFixed(2))) };
                      }
                      return { ...run, rule, fixture: { kind: "Synthetic camera pan with real model observations",
                        labels: "tests/fixtures/bench-labels.json", expectedModelSha256: LITE0_SHA256,
                        tasksVersion: TASKS_VERSION, results } };
                    }""",
                    [LABELS["rule"], bool(long_clip), bool(save_run)],
                )
                run["fixture"]["browser"] = f"Chrome {browser.version}"
                browser.close()
        finally:
            server.terminate()
    if long_clip:
        if save_run:
            save_run.write_text(json.dumps(run, separators=(",", ":")) + "\n")
            run.pop("observations")
        run["os"] = platform.platform()
        run["hardware"] = platform.machine()
        if platform.system() == "Darwin":
            run["hardware"] = subprocess.check_output(["sysctl", "-n", "machdep.cpu.brand_string"], text=True).strip()
        with long_clip.open("rb") as stream:
            run["clipSha256"] = hashlib.file_digest(stream, "sha256").hexdigest()
        print(json.dumps(run, separators=(",", ":")))
        if run["completed"] != 3000 or run["status"] != "complete":
            raise ValueError("Incomplete scan. Inspect the manifest.")
        if (run["source"]["width"], run["source"]["height"]) != (1280, 720):
            raise ValueError("Expected 720p square-pixel input.")
        return
    if run["source"]["fingerprint"] != hashlib.sha256(clip.read_bytes()).hexdigest():
        raise ValueError("The indexed clip differs from the rendered file.")
    print(json.dumps(run["fixture"], indent=2))
    if len(run["observations"]) != run["total"] or run["total"] != 210:
        raise ValueError("The scan did not finish.")
    (SAMPLES / "bench.json").write_text(json.dumps(run, separators=(",", ":")) + "\n")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--index", action="store_true", help="Scan the existing short clip with Chrome and Playwright.")
    mode.add_argument("--long", type=Path, help="Render a 10 minute 720p test input to this file instead.")
    mode.add_argument("--benchmark", type=Path, help="Scan a rendered long clip and emit JSON to stdout.")
    parser.add_argument("--save-run", type=Path, help="Also save complete observations for a benchmark run.")
    args = parser.parse_args()
    if args.save_run and not args.benchmark:
        parser.error("--save-run requires --benchmark")
    if args.index or args.benchmark:
        index(args.benchmark, args.save_run)
    else:
        render(args.long or SAMPLES / "bench.mp4", long=bool(args.long))


if __name__ == "__main__":
    main()
