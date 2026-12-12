"""Exercise the FastAPI server with Chrome's synthetic camera and bundled media.

Install requirements.txt and playwright. Run with --mock or --weights /path/to/yolov8n.pt.
The server only listens on loopback. No physical camera or copilot service is used.
"""

import argparse
import hashlib
import json
import os
import socket
import subprocess
import sys
import tempfile
import time
from contextlib import contextmanager
from pathlib import Path
from urllib.error import URLError
from urllib.request import urlopen

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
SAMPLES = ROOT / "static" / "samples"


@contextmanager
def server(weights, work):
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
    url = f"http://127.0.0.1:{port}"
    env = {
        **os.environ,
        "YOLO_MOCK": "0" if weights else "1",
        "YOLO_WARMUP": "1",
        "YOLO_CONFIG_DIR": str(work / "ultralytics"),
        "MPLCONFIGDIR": str(work / "mpl"),
        "YOLO_OFFLINE": "true",
    }
    if weights:
        env["YOLO_MODEL"] = str(weights.resolve(strict=True))
    with subprocess.Popen(
        [sys.executable, "-m", "app", "--port", str(port)], cwd=ROOT, env=env, stdout=subprocess.DEVNULL
    ) as process:
        try:
            deadline = time.monotonic() + 70
            while time.monotonic() < deadline:
                if process.poll() is not None:
                    raise RuntimeError("Server exited during startup.")
                try:
                    with urlopen(url + "/health", timeout=2) as response:
                        status = json.load(response)["model"]
                except (URLError, TimeoutError):
                    time.sleep(0.25)
                    continue
                if status["error"]:
                    raise RuntimeError(status["error"])
                if status["state"] in ("mock", "ready"):
                    assert status["mock"] is (not weights) and status["ready"] is bool(weights), status
                    yield url, status
                    return
                time.sleep(0.25)
            raise TimeoutError("Detection server did not warm up.")
        finally:
            process.terminate()
            try:
                process.wait(timeout=8)
            except subprocess.TimeoutExpired:
                process.kill()


def exercise(page, url, weights):
    sent, received, posts, dialogs, errors = [], [], [], [], []

    def inspect_socket(ws):
        assert ws.url == url.replace("http:", "ws:") + "/ws/detect"

        def capture(payload):
            if isinstance(payload, str):
                packet = json.loads(payload)
                if packet["type"] == "frame_meta":
                    sent.append(packet["id"])

        def receipt(payload):
            packet = json.loads(payload)
            if packet["type"] == "detections":
                received.append(packet["frame_id"])

        ws.on("framesent", capture)
        ws.on("framereceived", receipt)

    def confirm(dialog):
        dialogs.append(dialog.message)
        if len(dialogs) == 1:
            dialog.dismiss()
        else:
            dialog.accept()

    page.on("dialog", confirm)

    def on_error(exc):
        errors.append(str(exc))
        print(f"Browser error: {exc}", file=sys.stderr)

    page.on("pageerror", on_error)
    page.on("websocket", inspect_socket)
    page.on("request", lambda req: posts.append(req.url) if req.method == "POST" else None)
    page.goto(url + "/?demo=bench&debug")
    page.wait_for_function("window.__rtd?.state.serverAvailable")
    page.wait_for_function("__rtd.state.frameReport?.sampled?.seq === 40")
    assert page.inner_text("#runtimeLocation") == "Browser engine"
    page.click("#tab-detect")
    page.click("#engineSettings summary")
    radio = page.locator("label.engine").filter(has=page.locator('input[value="server"]'))
    assert url in radio.inner_text()
    radio.click()
    assert url in dialogs[0]
    assert page.evaluate("__rtd.state.engineId !== 'server'") and not posts and not sent
    radio.click()
    assert url in dialogs[1]
    assert page.inner_text("#runtimeLocation") == ("Server engine" if weights else "Simulated server")
    page.set_input_files("#uploadDetect", SAMPLES / "kitchen.jpg")
    page.wait_for_function("__rtd.state.frameReport?.detections?.length > 0")
    still = page.evaluate("__rtd.state.frameReport")
    expected_engine = "server" if weights else "server-mock"
    assert still["engine"] == expected_engine
    assert len(posts) == 1 and posts[0].startswith(url + "/api/detect?")
    if weights:
        assert still["class_counts"].get("bottle"), still["class_counts"]
    page.click("#cameraToggle")
    page.click("#cameraToggle")
    page.wait_for_function("__rtd.state.source?.kind === 'camera' && __rtd.state.frameReport?.sampled?.id >= 3")
    assert page.evaluate("__rtd.state.frameReport.engine") == expected_engine
    page.evaluate("window.cameraTracks = __rtd.state.stream.getTracks()")
    assert page.evaluate("cameraTracks.every(t => t.label.toLowerCase().includes('fake'))")
    page.click("#rvLive")
    page.wait_for_function("parseInt(document.getElementById('rvStats').textContent) >= 5")
    page.click("#pauseButton")
    # Leave several unobserved slots, then simulate a camera unplug during the pause.
    page.wait_for_timeout(900)
    page.evaluate("cameraTracks[0].dispatchEvent(new Event('ended'))")
    assert page.is_disabled("#pauseButton") and page.is_hidden("#rvLive")
    assert page.inner_text("#hudState") == "Disconnected"
    page.click("#rvEvidence summary")
    with page.expect_download() as live_export:
        page.click("#rvJSON")
    live = json.loads(live_export.value.path().read_text())["run"]
    assert live["live"] and live["status"] == "complete" and live["simulated"] is (not weights)
    assert live["total"] >= len(live["observations"]) + 2
    assert live["profile"]["skipped"] == live["total"] - len(live["observations"])
    page.click("#rvEvidence summary")
    page.click("#cameraToggle")
    assert page.evaluate("cameraTracks.every(t => t.readyState === 'ended')")
    assert len(received) >= 5 and set(received) <= set(sent)
    page.set_input_files("#videoFile", SAMPLES / "bench.mp4")
    page.wait_for_function("__rtd.state.source?.kind === 'video' && __rtd.state.frameReport?.sampled?.id > 0")
    assert page.evaluate("__rtd.state.frameReport.engine") == expected_engine
    initial = page.evaluate("__rtd.state.frameReport.sampled")
    page.locator("#videoSeek").evaluate("s => {s.value=8; s.dispatchEvent(new Event('input'))}")
    page.wait_for_function("Math.abs(__rtd.state.frameReport?.sampled?.timeUs - 8000000) < 50000")
    seek = page.evaluate("__rtd.state.frameReport.sampled")
    assert seek["runId"] == initial["runId"] and seek["id"] > initial["id"] and seek["id"] in received
    assert sent == sorted(set(sent)) and received == sorted(set(received)) and set(received) <= set(sent)
    before = len(posts)
    page.click("#rvScan")
    page.wait_for_function(
        """() => {
        const message = document.querySelector('#rvMessage').textContent;
        return message.includes('Scan complete') || message.includes('failed');
    }""",
        timeout=120000,
    )
    assert "184/210" in page.inner_text("#rvStats"), page.inner_text("#rvMessage")
    page.click("#rvEvidence summary")
    with page.expect_download() as download:
        page.click("#rvJSON")
    run = json.loads(download.value.path().read_text())["run"]
    assert run["status"] == "complete" and run["simulated"] is (not weights)
    profile = run["profile"]
    assert profile["path"] == "server" and profile["detectorCalls"] == len(posts) - before == 184, profile
    expected_hash = hashlib.sha256(weights.read_bytes()).hexdigest() if weights else None
    assert profile["modelHash"] == expected_hash
    assert (profile["version"] == "mock") is (not weights)
    page.wait_for_function("__rtd.state.frameReport?.sampled?.fingerprint")
    assert page.evaluate("__rtd.state.frameReport.engine") == expected_engine
    counters = (len(sent), len(posts))
    page.click("#rvEight")
    page.wait_for_function("document.querySelector('#rvDiff').textContent.includes('0 scan calls')")
    assert counters == (len(sent), len(posts))
    page.reload()
    page.wait_for_function("window.__rtd?.state.serverAvailable")
    assert page.inner_text("#runtimeLocation") == "Browser engine"
    assert not errors, errors
    return {
        "model": profile["version"],
        "classCounts": still["class_counts"],
        "socketReceipts": len(received),
        "seekFrame": seek["id"],
        "scanCalls": profile["detectorCalls"],
        "usable": profile["covered"],
        "total": run["total"],
        "scanMs": round(profile["scanMs"]),
        "consentPrompts": len(dialogs),
        "liveSkipped": live["profile"]["skipped"],
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    group = parser.add_mutually_exclusive_group(required=True)
    group.add_argument("--mock", action="store_true", help="Use simulated detections.")
    group.add_argument("--weights", type=Path, help="Use a local YOLOv8n model.")
    args = parser.parse_args()
    with (
        tempfile.TemporaryDirectory() as tmp,
        server(args.weights, Path(tmp)) as (url, status),
        sync_playwright() as pw,
    ):
        browser = pw.chromium.launch(
            channel="chrome",
            args=[
                "--use-fake-device-for-media-stream",
                "--use-fake-ui-for-media-stream",
            ],
        )
        try:
            results = exercise(browser.new_page(), url, args.weights)
            print(json.dumps({"startupPredictionMs": status["prediction_ms"], **results}, indent=2))
        finally:
            browser.close()


if __name__ == "__main__":
    main()
