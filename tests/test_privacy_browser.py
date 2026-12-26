"""Browser privacy acceptance. The model download is opt-in. Copilot uses only local test doubles."""

import json
import os
import shutil
import subprocess
import threading
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]


class BrowserServer(ThreadingHTTPServer):
    request_queue_size = 128


@pytest.fixture
def browser_page(tmp_path):
    """Serve the Pages layout from a project subdirectory on a clean profile."""
    playwright = pytest.importorskip("playwright.sync_api")
    root = tmp_path / "demo"
    root.mkdir()
    for filename in ["index.html", "favicon.svg", "sw.js"]:
        shutil.copyfile(ROOT / filename, root / filename)
    shutil.copytree(ROOT / "static", root / "static")
    with (
        BrowserServer(("127.0.0.1", 0), partial(SimpleHTTPRequestHandler, directory=tmp_path)) as server,
        playwright.sync_playwright() as pw,
    ):
        try:
            browser = pw.chromium.launch(channel="chrome")
        except playwright.Error as error:
            if "not found" in str(error) or "doesn't exist" in str(error):
                pytest.skip("Chrome is required for the browser privacy tests.")
            raise
        threading.Thread(target=server.serve_forever, daemon=True).start()
        try:
            yield browser.new_page(), f"http://127.0.0.1:{server.server_port}/demo/", root
        finally:
            browser.close()
            server.shutdown()


def test_copilot_reviews_exact_selection_and_consumes_still_consent(browser_page):
    page, url, _ = browser_page
    payloads = []

    def stream(route):
        payloads.append(route.request.post_data_json)
        route.fulfill(
            content_type="text/event-stream",
            body='event: delta\ndata: {"text":"test answer"}\n\nevent: done\ndata: {}\n\n',
        )

    page.route("**/static/app.js*", lambda route: route.fulfill(content_type="text/javascript", body=""))
    page.route("**/api/copilot", lambda route: route.fulfill(json={"system_prompt": "test instructions"}))
    page.route("**/api/copilot/stream", stream)
    page.goto(url)
    page.evaluate(
        """async () => {
          const {createCopilot, COPILOT_STORE} = await import("./static/copilot.js");
          localStorage.setItem(COPILOT_STORE, JSON.stringify({ keys: {grok: "legacy-key"}, attachFrame: true }));
          const els = Object.fromEntries(Array.from(document.querySelectorAll("[id]"), el => [el.id, el]));
          els.providerButtons = Array.from(document.querySelectorAll("[data-provider]"));
          els.providerGroup = document.querySelector(".provider-switch");
          // Isolate the panel from tab navigation. Use synthetic pixels with an opaque redaction.
          const panel = document.querySelector("#panel-copilot");
          panel.hidden = false;
          document.body.replaceChildren(panel);
          const picture = document.createElement("canvas");
          picture.width = picture.height = 32;
          const ctx = picture.getContext("2d");
          ctx.fillStyle = "red";
          ctx.fillRect(0, 0, 32, 32);
          window.unredacted = picture.toDataURL("image/jpeg");
          ctx.fillStyle = "black";
          ctx.fillRect(0, 0, 32, 32);
          window.redacted = picture.toDataURL("image/jpeg");
          const copilot = createCopilot({els, storage:localStorage, apiUrl:s=>s, toast:console,
            serverAvailable:()=>true, getSceneSummary:()=>"1 cup", isPrivacyEnabled:()=>true,
            getFrameDataUrl:()=>window.redacted});
          els.copilotAsk.addEventListener("click", copilot.ask);
          await copilot.loadCatalog();
        }"""
    )
    key = page.locator("#copilotKey")
    attach = page.locator("#copilotAttachFrame")
    send = page.locator("#copilotAsk")
    assert not key.input_value() and not attach.is_checked()
    key.fill("synthetic-key")
    page.locator("#copilotInput").fill("Question one")
    page.locator("#copilotUseScene").check(force=True)
    attach.check(force=True)
    send.click()
    dialog = page.locator("dialog[open]")
    assert dialog.locator("img").get_attribute("src") == page.evaluate("window.redacted")
    assert not payloads and not attach.is_checked()
    dialog.get_by_text("Cancel").click()
    assert not payloads
    attach.check(force=True)
    send.click()
    preview = dialog.locator("img").get_attribute("src")
    page.evaluate("window.redacted = window.unredacted")
    dialog.get_by_text("Send this still once").click()
    page.get_by_text("test answer", exact=True).wait_for()
    assert len(payloads) == 1 and payloads[0]["image"] == preview != page.evaluate("window.unredacted")
    assert payloads[0]["messages"] == [{"role": "user", "content": "Question one\n\nLabels in frame: 1 cup."}]
    page.locator("#copilotUseScene").uncheck(force=True)
    page.locator("#copilotInput").fill("Question two")
    send.click()
    assert not dialog.locator("img").count()
    assert not dialog.get_by_role("checkbox").is_checked()
    dialog.get_by_text("Send question").click()
    page.wait_for_function("document.querySelectorAll('.message-assistant:not(.is-streaming)').length === 2")
    assert len(payloads) == 2 and "image" not in payloads[1]
    assert payloads[1]["messages"] == [{"role": "user", "content": "Question two"}]
    assert "key" not in page.evaluate("JSON.stringify(localStorage)").lower()
    page.locator("#copilotInput").fill("Question three")
    send.click()
    dialog.get_by_role("checkbox").check(force=True)
    assert "Question one" in dialog.inner_text()
    dialog.get_by_text("Send question").click()
    page.wait_for_function("document.querySelectorAll('.message-assistant:not(.is-streaming)').length === 3")
    assert len(payloads[-1]["messages"]) == 5 and "image" not in payloads[-1]


@pytest.mark.skipif(os.environ.get("TEST_OFFLINE") != "1", reason="Set TEST_OFFLINE=1 to download the pinned runtime.")
def test_verified_offline_pack(browser_page, tmp_path):
    page, url, root = browser_page
    clip = tmp_path / "fresh.mp4"
    subprocess.run(
        [
            "ffmpeg", "-loglevel", "error", "-loop", "1", "-i", str(root / "static/samples/kitchen.jpg"),
            "-vf", "scale=640:-2,drawbox=x=10:y=10:w=10:h=5:color=green:t=fill",
            "-r", "12", "-t", "1", "-pix_fmt", "yuv420p", "-c:v", "libx264", str(clip),
        ],
        check=True,
    )
    page.on("pageerror", lambda error: print(error.stack))
    page.goto(url)
    page.wait_for_function("document.querySelector('#offlineSettings button:not(:disabled)')")
    start = page.locator("#offlineSettings button").first
    # Cancel an in-flight install and check that the staged cache never became active.
    start.evaluate("button => { button.click(); button.click(); }")
    page.wait_for_function("document.querySelector('#offlineSettings button').textContent === 'Install offline'")
    assert page.evaluate("caches.keys()") == []
    start.evaluate("button => button.click()")
    page.wait_for_function("document.querySelector('#offlineSettings button').textContent !== 'Cancel'", timeout=120000)
    assert "Ready offline." in page.locator("#offlineSettings").text_content()
    old = page.evaluate("caches.keys()")
    assert len(old) == 2
    # Simulate an outdated revision. A successful upgrade must collect the previous generation.
    page.evaluate("""async () => {
        const index = await caches.open("realtime-detection:" + document.baseURI);
        const pointer = new URL(".offline-active", document.baseURI).href;
        const active = await (await index.match(pointer)).json();
        await index.put(pointer, Response.json({...active, version: "old"}));
    }""")
    page.reload()
    page.wait_for_function("document.querySelector('#offlineSettings button')?.textContent === 'Update offline files'")
    start.evaluate("button => button.click()")
    page.wait_for_function("document.querySelector('#offlineSettings button').textContent !== 'Cancel'", timeout=120000)
    upgraded = page.evaluate("caches.keys()")
    assert len(upgraded) == 2 and len(set(upgraded) - set(old)) == 1
    # Invalidate the online shell. The unverified release cannot replace the active copy.
    path = root / "static/offline-manifest.json"
    pack = json.loads(path.read_text())
    pack["version"] = "corrupt-release"
    pack["assets"][0]["sha256"] = "0" * 64
    path.write_text(json.dumps(pack))
    page.reload()
    page.wait_for_function("document.querySelector('#offlineSettings button')?.textContent === 'Update offline files'")
    start.evaluate("button => button.click()")
    page.wait_for_function("document.querySelector('#offlineSettings button').textContent !== 'Cancel'")
    assert page.evaluate("caches.keys()") == upgraded
    trace = []
    page.context.on(
        "request",
        lambda req: trace.append({
            "method": req.method,
            "url": req.url.replace(url, "./"),
            "initiator": "service-worker" if req.service_worker else "client",
        }),
    )
    page.context.set_offline(True)
    page.reload(wait_until="domcontentloaded")
    page.wait_for_function("document.querySelector('#offlineSettings')?.textContent.includes('Ready offline.')")
    page.evaluate("""() => {
      const input = document.createElement("input");
      input.type = "file";
      input.id = "offline-test-file";
      document.body.append(input);
    }""")
    page.locator("#offline-test-file").set_input_files(clip)
    result = page.evaluate(
        """async () => {
          const {scanVideo} = await import("./static/review/indexer.js");
          const file = document.querySelector("#offline-test-file").files[0];
          const run = await scanVideo({file, fps: 3});
          return {profile: run.profile, fingerprint: run.source.fingerprint, status: run.status, error: run.error};
        }"""
    )
    assert result["status"] == "complete", result
    assert result["profile"]["covered"] == 3 and result["profile"]["candidates"] > 0
    # Train on four independent photos with the real cached embedder. Test
    # a fifth image, then run the occlusion map with the network still off.
    loc = page.locator
    loc("#openLearn").click()
    for label, photos in [("inside", ["desk", "kitchen"]), ("outside", ["street", "coast"])]:
        loc("#mlAdd").click()
        loc("#mlClassName").fill(label)
        loc("#mlFiles").set_input_files([root / f"static/samples/{photo}.jpg" for photo in photos])
        page.wait_for_function("!document.querySelector('#mlAdd').disabled")
    assert loc("#mlCount").text_content() == "4 photos"
    loc("#mlTrain").click()
    loc('[data-ml-view="try"]').click()
    loc("#mlTestFile").set_input_files(root / "static/samples/boulevard.jpg")
    loc("#mlInputPreview").wait_for()
    assert loc("#mlScores .ml-score").count() == 2
    loc("#mlExplain").click()
    loc('#mlExplain[aria-pressed="true"]').wait_for()
    loc("#mlClose").click()
    # No personal image names in requests, including behind a service worker.
    loc("#openAtlas").click()
    loc("#atImport").click()
    loc("#atFiles").set_input_files([
        {"name": f"private-shot-{photo}.jpg", "mimeType": "image/jpeg",
         "buffer": (root / f"static/samples/{photo}.jpg").read_bytes()}
        for photo in ["coast", "desk", "street", "kitchen"]
    ])
    page.wait_for_function("document.querySelector('#atDataset').value === 'local'")
    assert loc("#atCount").text_content() == "4 images"
    assert loc("#atShare").is_disabled()
    loc("#atQuery").set_input_files(root / "static/samples/boulevard.jpg")
    page.wait_for_function("document.querySelector('#atName').textContent === 'boulevard.jpg'")
    assert loc("#atResults .at-result").count() == 4
    assert loc("#atShare").is_disabled()
    loc("#atClose").click()
    loc("#atResults .at-result").first.wait_for(state="detached")
    assert not any("private-shot-" in row["url"] for row in trace)
    assert any("mobilenet_v3_small.tflite" in row["url"] for row in trace)
    assert all(row["method"] == "GET" and "/api/" not in row["url"] for row in trace)
    if out := os.environ.get("OFFLINE_TRACE"):
        report = {"chrome": page.context.browser.version, "result": result, "disconnectedRequests": trace}
        Path(out).write_text(json.dumps(report, indent=2) + "\n")
    page.locator("#offlineSettings button").last.evaluate("button => button.click()")
    page.wait_for_function("async () => (await caches.keys()).length === 0")
    assert page.evaluate("navigator.serviceWorker.getRegistrations().then(rs => rs.length)") == 0
