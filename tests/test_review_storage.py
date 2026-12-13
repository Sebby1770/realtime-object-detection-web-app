"""Browser tests using Playwright and Chrome. Only the opt-in parity check fetches the detector."""

import os
import subprocess
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]


@pytest.fixture
def page():
    playwright = pytest.importorskip("playwright.sync_api")
    with (
        playwright.sync_playwright() as pw,
        subprocess.Popen(
            [sys.executable, "-S", "-m", "app", "--browser", "--port", "0"],
            cwd=ROOT,
            stdout=subprocess.PIPE,
            text=True,
        ) as server,
    ):
        try:
            url = server.stdout.readline().strip().split()[-1]
            try:
                browser = pw.chromium.launch(channel="chrome")
            except playwright.Error as error:
                if "not found" in str(error) or "doesn't exist" in str(error):
                    pytest.skip("Install Chrome to run the browser storage test.")
                raise
            page = browser.new_page(service_workers="block")
            page.goto(url + "/static/samples/kitchen.jpg")
            yield page
            browser.close()
        finally:
            server.terminate()


def test_persistent_index_survives_reload_quota_failure_and_resume(page):
    page.evaluate(
        """async () => {
          const { scanVideo } = await import("/static/review/indexer.js");
          const { listRuns } = await import("/static/review/storage.js");
          const file = new File([await (await fetch("/static/samples/bench.mp4")).blob()], "bench.mp4");
          const options = { file, useWorker: false, detect: () => [] };
          const stop = new AbortController();
          await scanVideo({ ...options, signal: stop.signal, onProgress(run) {
            if (run.completed === 2) stop.abort();
          } });
          if ((await listRuns()).length) throw Error("Temporary session left a record");

          // Abort the second checkpoint after writing its chunk but before writing the manifest.
          const put = IDBObjectStore.prototype.put;
          IDBObjectStore.prototype.put = function(value, ...args) {
            if (this.name === "runs" && value.completed === 50) {
              throw new DOMException("Full", "QuotaExceededError");
            }
            return put.call(this, value, ...args);
          };
          const run = await scanVideo({ ...options, persist: true });
          if (run.status !== "interrupted" || run.completed !== 50 || !run.error.includes("full")) {
            throw Error("Missed quota failure");
          }
        }"""
    )
    page.reload()
    result = page.evaluate(
        """async () => {
          const { scanVideo } = await import("/static/review/indexer.js");
          const { listRuns, loadRun, saveRun, deleteRun } = await import("/static/review/storage.js");
          const file = new File([await (await fetch("/static/samples/bench.mp4")).blob()], "bench.mp4");
          const [header] = await listRuns();
          if (header.observations || header.completed !== 25) throw Error("Incorrect checkpoint");
          const old = await loadRun(header.id);
          const stop = new AbortController();
          const called = [];
          const partial = await scanVideo({ file, resume: old, persist: true, signal: stop.signal,
            useWorker: false, detect: (_, {token}) => { called.push(token.seq); return []; },
            onProgress: run => { if (run.completed === 57) stop.abort(); }
          });
          const saved = await loadRun(header.id);
          if (saved.status !== "cancelled" || saved.observations.length !== 57) throw Error("Incomplete save");
          let rejected = false;
          try { await saveRun(old); } catch { rejected = true; }
          if (!rejected) throw Error("Stale writer accepted");
          await deleteRun(header.id);
          if (await loadRun(header.id)) throw Error("Delete failed");
          const other = { ...partial, id: "test-expiry", storageRevision: undefined };
          await saveRun(other, { days: 1 / 86400000 });
          await new Promise(resolve => setTimeout(resolve, 20));
          if (await loadRun(other.id) || (await listRuns()).length) throw Error("Expiry failed");
          return { called, keys: saved.observations.map(row => row.seq) };
        }"""
    )
    assert result["called"] == list(range(25, 57))
    assert result["keys"] == list(range(57))


@pytest.mark.skipif(os.getenv("TEST_INDEXER_PARITY") != "1", reason="Requires network for the pinned browser model.")
def test_real_worker_and_main_thread_replay_the_same_fixture(page):
    result = page.evaluate(
        """async () => {
          const { scanVideo } = await import("/static/review/indexer.js");
          const { evaluateRule } = await import("/static/review/rules.js");
          const { rule } = await (await fetch("/static/samples/bench.json")).json();
          const file = new File([await (await fetch("/static/samples/bench.mp4")).blob()], "bench.mp4");
          const runs = [];
          for (const useWorker of [true, false]) {
            const run = await scanVideo({ file, useWorker });
            runs.push({
              status: run.status,
              profile: run.profile,
              slots: run.observations.map(row => [row.seq, row.requestedUs, row.timeUs, row.status]),
              events: evaluateRule(run.observations, { ...rule, total: run.total })
                .map(event => [event.firstSeq, event.lastSeq, event.status]),
            });
          }
          return runs;
        }"""
    )
    worker, main = result
    assert worker["profile"]["path"] == "worker", worker["profile"]
    assert main["profile"]["path"] == "main"
    assert worker["status"] == main["status"] == "complete"
    assert worker["profile"]["detectorCalls"] == main["profile"]["detectorCalls"] == 184
    assert worker["slots"] == main["slots"]
    assert len(worker["slots"]) == 210
    assert all(requested == actual == seq * 200_000 for seq, requested, actual, _status in worker["slots"])
    assert worker["events"] == main["events"]
    assert [event[-1] for event in main["events"]] == ["below", "match", "review", "match"]
