# Review a recording and hand off the result

[Walkthrough](bench-review.mp4) · [Example video](../static/samples/bench.mp4) · [Sample JSON](example-review.json) · [Printable HTML](example-review.html) · [Scorecard](bench-scorecard.json)

## The first 90 seconds

Run `python3 -m app --demo`. **Prepared example** means the recording and observations came from the repository. A browser can inspect them without a model download. **Run details** identifies the detector, run, model hash when available, processing dimensions, timings and gaps.

| Time | Action | Check |
|---|---|---|
| 0–15 s | Open the example. Show the yellow zone and the striped timeline. | At 5 samples/s, 184 of 210 samples are usable. Black frames account for the remaining 26. |
| 15–35 s | Choose the 6.4 s visit. Use **First sample**, **Last sample** or **Replay ±2 s**. | The first and last supported observations are 8.0 s and 14.4 s. A detector score is confidence in a box. Duration comes from the recording clock. |
| 35–50 s | Switch to **8 s**. | Two automatic matches become one. The longer visit lasts 9.6 s. The app reports the removed interval and additional scan calls. |
| 50–70 s | Return to **5 s**. Pick **Needs review** and scrub to 22 s. | The view goes black from 19.4 to 24.6 s. Add a note and mark it unresolved. |
| 70–90 s | Download the report. Show the rule history, coverage gap and reviewer’s note. | The original 12-second span and the reviewer decision are separate fields. An engineer can reproduce this result from JSON and the source. |

Try a new file with **Try my video**, or choose **Run a live test** in a setting where camera use has been approved. In a meeting without camera permission, keep the [recording](bench-review.mp4) and the [report](example-review.html) available locally. The short clip is staged. A separate [ten-minute benchmark](BENCHMARK.md#ten-minute-performance-run) measures indexing cost.

## Analyze your own clip

1. Open or drop a video. The player starts paused. **Review → Index settings** shows a storage estimate and a seven-day save option. Leave it off for an in-memory scan. The standard scan uses 5 samples/s, up to 640 px analysis width and a 5% confidence floor.
2. Select **Index video**. The timeline marks gaps as work proceeds. Cancel to pause. If saved, reopen the run from **Saved runs & rules**, relink the same bytes and resume. Select the original engine for a resume. **New scan** replaces the active in-memory index. Export important decisions first.
3. Choose a class and score, then drag a zone on the source or enter percentages with the keyboard. The rule uses each box centre. A strict five-second limit excludes exactly five seconds. Two consecutive detections support entry and two clear samples close the visit. The 0.2 s sampling interval limits boundary precision.
4. Use Left and Right on the timeline to move by one sample. Home and End go to the first and last slots. The slider announces the source time and the detected class or gap. Use **Next pending** to jump to an undecided visit. Edit the bounds and note before accepting, rejecting or leaving the visit unresolved. **Undo** records the reversal in the history.
5. Save a rule to reuse its class, geometry, score and duration. Check the geometry on a new camera angle. Compatible edits replay stored candidates with no new inference. Earlier decisions remain in history and must be checked again when the rule changes.

The indexer caps a scan at 60,000 slots and stops at its 500,000-candidate budget. Split long or dense recordings. The JSON importer limits input to 128 MiB. Matching bytes matter even when two files have the same name. A re-encoded copy needs its own index.

## Share evidence deliberately

| Export | Contents | How to use it |
|---|---|---|
| [Review JSON](example-review.json) | Filename, source fingerprint, run and model metadata, candidate boxes, rule history, reviewer actions and derived visits | On a second browser, select **Review → Saved runs & rules → Import JSON** and **Relink video**. Select the original [bench.mp4](../static/samples/bench.mp4). The app recomputes results from observations and validates the source before replay. |
| [HTML report](example-review.html) | Script-free summary, times, results, decisions, coverage gaps and expandable history | Open locally or print. The [rendered example](screenshots/report.jpg) shows two scripted decisions and two pending visits. |
| Issue note | Short text summary | Inspect before attaching it to an issue. The app never posts to a tracker. |
| Still or clip | Original image or a silent, re-encoded excerpt of up to 15 s, bounded to 1280 × 720 | Check the preview before saving. A clip is a viewing aid. Use the observations and original recording for precise times. Clip export depends on browser recording support. |

Review JSON and HTML contain no camera or video pixels. Names, timestamps, detections and free text can still be sensitive. Fingerprints check that media matches. They do not authenticate a reviewer or guarantee a report has never been changed. Save a temporary run deliberately to retain decisions in this browser. Delete it under **Saved runs & rules**. Clearing site data can also remove the local copy.

**Live review** uses the same rule evaluator. The camera preview may run faster than the five-slot-per-second observation grid. Each review stops after ten minutes. Pauses and disconnects can leave gaps. Export before closing the source. Live sessions have no recording to relink. The optional ring holds the last 20 live stills in memory. Blur disables original-media export and clears the ring.

## Where it can be wrong

| Evidence | Failure and response |
|---|---|
| [Obstruction at 22 seconds](screenshots/obstruction.jpg) | Black frames conceal the target. The rule abstains. The scorer counts the obscured positive as missed. A partial obstruction or a cut with textured content may evade the uniform-frame check. |
| [Five to eight seconds](screenshots/rules.jpg) | A short dropout near a time boundary can reverse a decision. Inspect the first and last samples and check whether a gap touches the boundary. |
| [Boundary and overlap fixtures](../tests/rules.test.js) | Box jitter can cross a zone edge. Entry and exit use a small margin. Two bottles can trade places. The rule measures occupancy by class and cannot establish object identity. |
| [Interrupted checkpoint tests](../tests/test_review_storage.py) | Quota errors or a closed tab can leave a partial scan. Reopen the last committed chunk and check the unprocessed tail. Empty detections in a usable frame and unsampled time are separate states. |
| [Privacy regression test](../tests/e2e/server.spec.js) | A class filter can hide the person label. Blur retains detected person boxes independently of that filter. It cannot cover a missed person, the first unknown server frame or movement between samples. |

## Device and browser coverage

The recorded runs used macOS on an Apple M4 Pro. The [cold trace](cold-start.json) records the exact operating system, Chrome version and model downloads. The test environment used browser automation and a synthetic camera. Browser support depends on local codecs, WebGL, WebAssembly, storage and camera permissions.

| Environment | Exercised | Open work |
|---|---|---|
| Chrome 158 on macOS | Real Lite0 GPU worker and main-thread comparison, fresh scans, disconnected reload and rollback, synthetic camera, server tests with real YOLOv8n and mock, portable reports | Real bench camera, projector and call software |
| Playwright WebKit on macOS | Staged static site, real fresh scan, cancel and resume, evidence handoff, simulated server, keyboard and clip preview | Physical iPhone, iOS Safari, long thermal runs |
| Playwright Firefox on macOS | Prepared review, exports, class filtering, simulated server and source errors | Fresh model and offline qualification on supported hardware |
| 375 × 812 and 1440 × 900 in Chrome | Keyboard and focus, touch emulation, light and dark mode, automated accessibility checks | Screen reader and physical touch-device verification |
| Windows integrated GPU | No measurements available | Repeat cold, warm, scan, live and offline checks before making Windows performance claims |

## Reproduce the checks

Use the [development setup](../README.md#development). The extended checks also need Python Playwright and installed Chrome. Start `python3 -m app --browser` in another terminal for the URL-based scripts. The Pages script stages a copy under the project subpath and starts its own server. It verifies every manifest hash through the browser. A static server may return 404 for the optional same-origin health probe.

```sh
python -m pip install "playwright>=1.55,<2"
python -m playwright install webkit
PYTEST_DISABLE_PLUGIN_AUTOLOAD=1 YOLO_WARMUP=0 TEST_OFFLINE=1 TEST_INDEXER_PARITY=1 python -m pytest -q
python scripts/verify_pages.py --scan
python scripts/verify_pages.py --browser webkit --scan
python scripts/review_cycles.py
python scripts/cold_start.py --url http://127.0.0.1:8000/
python scripts/soak.py --url http://127.0.0.1:8000/ > /tmp/soak.jsonl
python scripts/server_acceptance.py --mock
node scripts/evaluation.mjs
```

For the real server path, install `requirements.txt` in an environment with Python Playwright and run `python scripts/server_acceptance.py --weights /path/to/yolov8n.pt`. The script uses a local test server. Provider checks use scripted responses. See [benchmark reproduction](BENCHMARK.md) for FFmpeg generation, the independent scorer, expected counts and sample-size gates.

## Release and rollback

- The review branch contains v3 base `0fb954c` from [#3](https://github.com/Sebby1770/realtime-object-detection-web-app/pull/3), the media workspace from `1e57791` and the v4 review work. [#4](https://github.com/Sebby1770/realtime-object-detection-web-app/pull/4) targets that v3 branch. The pre-release main baseline was `2feff9e`. The tested v4 application at `c62ae1e` serves offline shell `64b07de0d2eb2f39`.
- To release the stack together after approval, integrate #4 into the v3 branch, rerun the combined checks on #3 and review the full diff before merging #3 to main. If #3 lands first, retarget #4 to main and rerun it before merging. Pages deploys on main. Verify `?demo=bench`, the expected version and the full static package on the deployed origin.
- To roll back, revert the release change on a new branch from main, verify the previous app and publish through the normal review path. Preserve the previous build's whole asset set. For a locally installed offline bundle, remove it in the offline controls while online and reinstall the verified package. Export reviews before clearing site data.

## What still needs evidence

The synthetic example reuses the repository’s [kitchen photograph](../static/samples/kitchen.jpg) from `0d9c61e`. It adds scripted movement, no partner recordings and no new camera subjects. The repository carries the [MIT license](../LICENSE). No independent ownership or release record for third-party imagery is asserted. Record permission and redistribution scope separately before using field footage.

The [study protocol](STUDY.md) covers recruitment, a counterbalanced comparison and time to a correct handoff. The [evaluation protocol](BENCHMARK.md#score-an-independent-test-set) requires separately held-out, adjudicated material. Reviewer speed, field precision, confidence intervals, cross-device reliability and adoption remain unmeasured. A single staged clip cannot qualify any of those outcomes.
