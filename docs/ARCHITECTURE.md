# Architecture (v5.1)

Realtime Detection is one page that runs in two places. GitHub Pages serves it as static files and detection runs in the tab. The local FastAPI server serves the same `index.html` and adds YOLOv8, the virtual camera bridge, and the copilot. There is no build step: the browser loads ES modules from `static/` directly.

```
                 ┌──────────────── browser tab ────────────────┐
 camera / file  ─┤ capture canvas ─┬─► browser engine ──────────┤─► detection JSON ─► monitor, zones, session, diary
 synthetic feed  │                 │   (MediaPipe / TF.js)      │
                 │                 └─► WebSocket ───────────────┼──► FastAPI /ws/detect ─► YOLOv8 + tracker
                 │ studio canvas ◄── person mask / box mask     │
                 │      │                                       │
                 │      ├─► clean-feed window (BroadcastChannel)│
                 │      ├─► MediaRecorder (WebM / MP4)          │
                 │      └─► POST /api/virtualcam/frame ─────────┼──► pyvirtualcam / MJPEG
                 │ copilot panel ── POST /api/copilot/stream ───┼──► xAI / OpenAI / Anthropic (SSE relay)
                 └──────────────────────────────────────────────┘
```

## The detection JSON

Every engine produces the same payload, so nothing downstream knows or cares which one ran.

```json
{
  "type": "detections",
  "frame_width": 640,
  "frame_height": 360,
  "confidence_threshold": 0.35,
  "class_counts": { "person": 1, "cup": 1 },
  "detections": [
    {
      "label": "person",
      "confidence": 0.91,
      "box": { "x": 104.5, "y": 28.8, "width": 83.2, "height": 201.6 },
      "track_id": 1,
      "trail": [{ "x": 146.1, "y": 129.6 }],
      "velocity": { "x": 1.5, "y": 0 },
      "hits": 4
    }
  ],
  "latency_ms": 12.4,
  "inference_ms": 9.8,
  "frame_id": 41,
  "session": { "frames_processed": 41, "detections_total": 96, "classes_seen": ["cup", "person"], "roi_alerts": 0, "average_latency_ms": 11.9 }
}
```

`frame_id` is only sent by the server. The browser adds `rtt_ms`, the round trip it measured, to server payloads.

## Frontend modules (`static/`)

| Module | Job |
|---|---|
| `app.js` | Orchestrator: sources, the detection loop, the render loop, zones, studio wiring, session views, commands and shortcuts |
| `review/workspace.js` | Recording review, live events, decisions and evidence previews |
| `review/indexer.js`, `review/inference-worker.js` | Source fingerprint, sample timing, bounded worker inference, cancellation and profiling |
| `review/rules.js`, `review/evidence.js` | Derive visits and gaps from observations, compare revisions and validate evidence |
| `review/clip.js` | Silent, bounded media excerpts with preview, explicit save and resource cleanup |
| `review/storage.js` | Optional local IndexedDB checkpoints, expiry, deletion and resume |
| `offline.js`, `offline-assets.js`, `../sw.js` | Verified, opt-in offline package, update and removal |
| `local-video.js` | Loads a playable local clip and releases its object URL when the source closes |
| `ui/preview.js` | Pairs each gallery image with saved predictions and checks the source request before displaying either. Prepared scenes stay out of session history. |
| `ui/objects.js`, `ui/tour.js` | Map still-image boxes to clipped source pixels, resolve overlapping hits and animate the tour from the current photo. |
| `ui/collection.js` | Retain up to 12 downscaled crops in tab memory. Export individual PNGs and a contact sheet without filenames. Clear pixels on privacy activation or page exit. |
| `ui/compare.js` | Apply a CSS divider to the visual overlay. Exports retain the full overlay. Switching sources, drawing zones or enabling privacy removes the clip. |
| `image-review.js`, `ui/image-review.js` | Serial image queue, cancellation, per-file results, thumbnail selection and JSON export |
| `core/dom.js` | `h()` element builder (text nodes only, never `innerHTML`), downloads, time stamps |
| `core/settings.js` | Validated, versioned settings store. Migrates 2.x settings. Pure, with injected storage |
| `engines/registry.js` | The engine list, browser default (EfficientDet-Lite0), and fallback (COCO-SSD Lite) |
| `engines/mediapipe.js` | MediaPipe Tasks Vision: EfficientDet detectors and the selfie segmenter. GPU, then CPU. Band coverage for mask trust |
| `engines/cocossd.js` | TensorFlow.js COCO-SSD Lite |
| `runtime-browser.js` | Runs a browser engine and returns detection JSON, with the JS tracker and session numbers |
| `runtime-server.js` | WebSocket client: reconnect with backoff, a reply watchdog, and quiet handling of `throttled` |
| `tracker.js` | IoU tracker with constant-velocity prediction and global greedy matching, the same algorithm as `app/tracker.py` |
| `glide.js` | Eases boxes between detections and fades out boxes that leave. Pure |
| `overlay.js` | Monitor drawing: frame lines, zones, boxes, trails, collision-free label tags, the heatmap, and the Session charts |
| `colors.js` | ColorChecker class palette and contrast-checked label ink. Pure |
| `studio.js` | Effects through a mask compositor (person mask or box mask), room-fill inpainting, plate learning, photo strip, and app guides |
| `copilot.js`, `sse.js`, `markdown.js` | Copilot panel, SSE reader, and safe Markdown (parsed to an AST and built with text nodes) |
| `ui/tabs.js`, `ui/palette.js`, `ui/toast.js` | ARIA tabs, command palette and shortcut sheet, and toasts |
| `scene-diary.js`, `audio.js` | Arrival and departure lines; one shared AudioContext for chimes, panning, and notes |
| `studio.html`, `clean-feed.js`, `clean-feed.css` | The clean-feed window |

### Motion Lab

The lab accepts a complete Review index, a prepared camera pan, the Junction simulation or a temporary browser scan. The lab owns its player. It never seeks the source player. A local scan uses the same five-sample-per-second indexer with EfficientDet-Lite0, independent of the detector selected on the monitor. Switching examples retains the most recent local scan until the dialog closes.

| Module | Responsibility |
|---|---|
| `motion/junction.js` | Deterministic 30-second simulation. The renderer and 300 observation samples share the same trajectory functions. |
| `motion/analysis.js` | Class-aware association across adjacent valid frames. Shortlist plausible boxes using size, velocity, overlap and centre distance. Assign each box and track at most once per frame. |
| `motion/gate.js`, `motion/settings.js` | Pointer and keyboard geometry, time windows and example links. A downward line makes leftward movement A. |
| `motion/player.js`, `motion/visuals.js` | Play, seek, replay and paint. Cache path and density layers. Interpolate only the generated scene between samples. |
| `motion/workspace.js`, `motion/media.js` | Manage source changes, file lifetimes, cancellation, range controls, log and filters. |
| `motion/report.js` | Build image-free exports from an explicit field list. HTML embeds inline SVG and no scripts. |

Each crossing uses a centre-line intersection on the finite segment, followed by confirmation beyond 0.0125 normalized units on the new side. The timestamp identifies the nearer sampled frame. Index gaps, occlusion, class changes and missing detections break continuity. Track IDs are local to a filter configuration. Adjusting the gate reevaluates intersections on existing tracks. Changing the confidence or class rebuilds tracks from the observations. Neither operation runs inference.

The selected sample range is inclusive. Exports record the exclusive end time of its last sample. JSON uses zero-based sample indices and CSV uses one-based sample numbers. The direction selector changes only the displayed log. An A or B path colour requires crossings in that direction alone within the selected time window. The occupancy map uses a smoothed logarithmic count of object centres.

### Annotation studio

`labels/media.js` adapts saved scenes, the current image queue and representative video samples to a common image coordinate system. Each image carries separate predictions and editable items. The editor starts from the confidence threshold at first open. It includes all available classes. Source detections, search results and review decisions remain unchanged. The queue ranks up to five images by their weakest suggestion, with reviewed images last.

`labels/project.js` maintains up to 60 undo steps per image, including approval. Editing a box clears approval. Drafts are scoped to the open source through a weak map. The optional JSON project omits image pixels and filenames. Restore checks source fingerprints and dimensions and validates every rectangle before changing any frame. Repeated files match in occurrence order. The limit is 500 boxes per image and 32 MiB per project file.

`labels/canvas.js` handles drag, resize, pan, wheel and touch interactions. `labels/geometry.js` maps pointer coordinates back to the image and clamps edits to its bounds. Each completed drag produces one history entry. The full-size working image is released on navigation. Video frames come from a separate local decoder.

`labels/metrics.js` processes only reviewed images. For each image, predictions at or above the confidence cutoff are matched by decreasing confidence to the highest-overlap unused box of the same class. The default minimum intersection over union is 0.5. Each box can match once. Precision, recall and F1 use aggregate counts. A 19-point sweep compares thresholds from 5% to 95%. The scorecard measures agreement with the reviewed examples, which may include the detector’s own suggestions.

`labels/dataset.js` writes a ZIP with CRC32 checksums and no external library. COCO category IDs start at one and YOLO class IDs at zero. Source names are replaced with sequential IDs. Optional JPEGs are encoded one at a time in the annotation coordinate system. The archive is limited to 256 MiB and 100,000 annotations. The default archive contains no image bytes.

### Object search

The prepared scene JSON, photo queue and video observations feed the same label matcher in `search/query.js`. Counts refer to instances of each requested label in one photo or frame. A single qualifying exclusion discards that entire frame. A gap, cut, failed sample or obstruction ends the current interval. Intervals start on the sample grid and end just before the next nonmatching slot. The first highest-scoring frame represents a tie.

The photo index in `image-review.js` keeps detections from 5% confidence in memory per queue entry and engine. The monitor and batch report use the current filters. Search can use a different threshold. Privacy masking has access to the unfiltered detections. Replacing the batch releases its cache keys.

`search/workspace.js` renders nine results per page. `search/thumbnails.js` queues seeks on one separate decoder and releases its object URL on close. `search/playback.js` uses the media clock to skip unmatched intervals without changing the dwell rule or its decisions. CSV and WebVTT exports cover the full result set. Shared links use a fragment with recognized labels and bounded numeric filters for the built-in examples.

### Recording review

The indexer reads a local recording through a temporary object URL. Each slot stores a requested time, a presentation timestamp when available, a status and any detections. Only one inference request is active at a time. MediaPipe runs in a worker where supported, with a main-thread fallback. Server analysis uses the explicitly selected relay. A failed local detector never initiates a server upload.

The rule evaluator consumes stored observations. Changing the rule reuses the existing index. Gaps, failed samples and occlusion are explicit so a reviewer can distinguish them from a covered sample with no matching objects. Evidence can be checked against a relinked source fingerprint. Opt-in checkpoints store the index in IndexedDB for seven days by default. See the [benchmark](BENCHMARK.md) for the fixture, scoring method and limitations.

Each observation is associated with a source generation and run. The indexed overlay reads one slot at a time and snaps to its recorded boxes. It clears accumulated heat when seeking in the index. The person-mask input is taken before the display filter. Filtered labels and detection JSON describe only the selected objects. An unsupported canvas blur uses an opaque fill. Neither option can cover a person the detector missed.

For a file of at most 8 MiB the source fingerprint is a plain SHA-256 digest. For larger files the `sha256-tree-8m:` digest covers the UTF-8 header `sha256-tree-8m:<byte length>:` followed by the raw SHA-256 digest of each consecutive 8 MiB chunk. This bounds memory usage and ties checkpoints to the whole file. The fingerprint is a content check, without an author signature.

A transaction writes the run manifest and new IndexedDB chunks together. Checkpoints are spaced 25 observations apart. The report schema `realtime-detection/review@1` stores observations, rules and reviewer changes separately. A portable rule uses `realtime-detection/rule@1`. Imports discard supplied derived events and rebuild the result. Decisions must match the visit and rule revision to apply. [Review guide](REVIEW.md) explains export limits and retention.

### Live loops

- **Detection loop** (`tick`): runs at the chosen detections per second. It draws the source into the capture canvas at the processing width, then either runs the browser engine or sends a JPEG over the WebSocket (one frame in flight at a time). Stills run once per change. A paused video runs once after a seek or an inference setting change. Reading independent photos leaves live tracks and session counters intact.
- **Render loop** (`renderFrame`): runs on `requestAnimationFrame` while a source is attached. It composites the studio picture, steps the glide, draws the overlay and heatmap, and updates the tally. While an output (clean feed, recording, or virtual camera) is running, a 40 ms timer takes over if animation frames stop, which browsers do for covered windows.

### Studio masks

`renderStudio` picks a mask each frame:

1. **Person mask**, when the effect targets people, the segmenter is ready, and every person box scores at least 0.18 coverage in each of three horizontal bands (mean at least 0.3). The selfie model is built for people near the camera; the band test catches far-off or side-on people whose head or back it misses.
2. **Box mask** otherwise: feathered rounded rectangles at quarter resolution.

Both go through the same compositor. Invisible fills the person region from the learned plate where the room has been seen, and elsewhere from a push-pull fill of the room's colours. The plate learns only outside the mask and the target boxes, and only after the current source has detections, so it never learns what the person looks like.

## Image Atlas (`static/atlas/`)

[Library ingestion](../static/atlas/library.js) normalises user files and object crops to the Model Lab input geometry. The two public collections include MobileNet features and a hash-checked image atlas. [Retrieval](../static/atlas/retrieval.js) computes the colour descriptor from decoded pixels. Both descriptors are unit vectors. Similarity blends the two cosines at query time.

The [map](../static/atlas/map.js) fits two PCA projections to the current collection and interpolates their coordinates. A deterministic grid assignment separates overlapping tiles. This layout is for navigation only. Queries score all original dimensions directly. [Session state](../static/atlas/session.js) stores the reference, two feedback lists and the mix. Comparing rankings excludes every marked candidate from both lists. A public link encodes only collection positions and display settings. A local reference disables sharing.

Feedback can become a new two-class Model Lab dataset. Its examples preserve source groups and disappear with the Atlas session. Exports retain filenames or rendered crops as described in the [user guide](IMAGE_ATLAS.md). See the [retrieval benchmark](ATLAS_BENCHMARK.md) and the [Earth classification benchmark](EARTH_BENCHMARK.md) for measured limitations.

## Model Lab (`static/learn/`)

The [lab controller](../static/learn/lab.js) coordinates one cancellable job at a time. The gallery and inspector share a selection. Changing a split or a dataset invalidates its metrics and learned weights. Custom examples remain in memory while the tab is open. Privacy mode clears them. Closing the lab releases the image embedder and camera tracks.

1. **Input.** The demo verifies its photo atlas and matches feature records to the encoder, model digest, runtime and photo IDs. The file, camera and annotation paths centre-crop each example to 224 × 224. New examples use the pinned Image Embedder on CPU. Exact duplicates are skipped or rejected on label conflicts.
2. **Split.** A deterministic shuffle partitions independent source groups. Every class needs training and held-out data. A camera session or video may contribute many crops, so the achieved ratio can differ from the request.
3. **Fit.** The browser and CLI share [classifier.js](../static/learn/classifier.js). A class-balanced softmax layer uses full-batch Adam and L2 regularisation. PCA, the nearest-centroid baseline and the learned layer fit on training vectors only. The scatter plot reduces the vectors to two axes for display. Inference uses all 1,024 dimensions.
4. **Evaluate.** Final-epoch metrics, class scores and errors use the same held-out examples as the baseline. Interactive masking runs the frozen encoder on the original and 36 altered crops. [Interpretation and reproduction](MODEL_LAB.md) and the [multi-split benchmark](FLOWER_BENCHMARK.md) describe limitations.
5. **Reuse.** The model loader accepts a bounded data-only format. It validates finite parameters, sizes, classes and the expected encoder identity. The experiment export contains aggregate metrics, settings and epoch history. Neither export contains photographs.

## Server (`app/`)

| Module | Job |
|---|---|
| `main.py` | Routes, lifespan warm-up, `TrustedHostMiddleware`, a pure-ASGI security-header middleware (it never buffers SSE or MJPEG), the WebSocket protocol, and copilot request limits |
| `detector.py` | YOLOv8 loading (`ModelUnavailable` with a clear message), `MockModel`, `model_status()`, `warmup()`, and `inference_ms` |
| `tracker.py` | The tracker, line for line with `static/tracker.js`. `tests/fixtures/tracker_cases.json` holds them to the same IDs |
| `copilot.py` | Provider-neutral raw HTTP: request shapes, image parts, model validation, SSE parsing for Chat Completions, Responses, and Messages, error mapping, and redaction |
| `virtualcam.py` | Latest-frame bridge for pyvirtualcam and the MJPEG feed |
| `__main__.py` | `python -m app [--host] [--port] [--reload] [--mock]` |

### Model readiness

`GET /health` reports service availability independently from `model.ready`. A metadata lookup can establish `loaded`. Startup decodes the bundled desk photograph and runs YOLO at the configured input size. Only a successful timed prediction qualifies a real model. The simulated detector reports `mock: true` and `ready: false`. With `YOLO_WARMUP=0`, the first detection can qualify the model.

`model.state` distinguishes `idle`, `loading`, `loaded`, `warming`, `ready`, `mock`, `failed`, and `timeout`. `prediction_ms` measures the prediction call. `warmup_ms` includes startup decoding and loading. The default job deadline is 30 seconds, adjustable with `YOLO_TIMEOUT_SECONDS`. A timed-out native call keeps its single execution slot until it exits. Its late result cannot qualify YOLO or mutate the tracker. Restart the process if the native call never returns.

The [qualification run](yolo-qualification.json) records one real CPU startup on an Apple M4 Pro with local YOLOv8n weights and one subsequent prediction per bundled photograph. Reproduce it with `python scripts/qualify_yolo.py` after installing the server dependencies. Ultralytics may download its default weights on first use. To use local weights, set `YOLO_MODEL` to the checkpoint path. Each detection response reports the runtime version, delegate and checkpoint SHA-256 when the weights are readable. Mock results identify themselves in both the version and delegate fields. These timings describe a single run and do not estimate steady-state throughput.

### WebSocket protocol

An optional `{"type":"frame_meta","id":42}` immediately preceding a binary JPEG assigns its reply a client-selected `frame_id`. IDs are nonnegative safe integers. A rejection also consumes the ID. Other clients continue to receive server sequence numbers. The client also sends configuration messages, zone alerts and `{"type":"reset_tracks"}`. Resetting the tracker after a seek preserves the open connection’s filters and session totals.

Server replies include `detections`, `config_ack`, `roi_alert_ack`, `throttled`, `dropped`, and `error`. A failed model reports `code: "model_unavailable"`.

### Copilot stream

`POST /api/copilot/stream` takes `{provider, apiKey, model?, messages, image?}`. It validates everything first, returning JSON 4xx on failure, then streams:

```
event: delta
data: {"text": "On the desk I can see "}

event: done
data: {"provider": "anthropic", "model": "claude-opus-5-5", "label": "Claude", "stop_reason": "end_turn"}
```

A stream always ends with exactly one `done` or one `error` (`{"status", "message"}`). Provider HTTP errors arrive as `error` events with the mapped status.

## Offline installation

To refresh the five saved scene files, run `python3 scripts/build_preview.py` with Python Playwright, installed Chrome and network access. The generator runs EfficientDet-Lite0 on each source JPEG, checks the downloaded model hash and records both hashes in the adjacent JSON file. Use `--scenes desk street` to regenerate a subset. The staged Pages test checks the saved data against the image and pinned model.

Run `node scripts/offline-manifest.mjs` after changing the shell and commit the updated manifest. Pages runs the same command with `--check` before publishing. The manifest lists the size and SHA-256 of each local asset. Its revision also includes the service worker. `static/offline-assets.js` pins the Lite0 and MobileNet models and the MediaPipe runtime, including SIMD, non-SIMD and module builds. Update the version and all corresponding hashes together when upgrading the runtime.

**Install offline** downloads the shell and runtime into a new cache under the deployment scope. A Web Lock serializes updates across tabs. The installer checks each file before storing it, then swaps one active-cache pointer. Cancelling or failing verification preserves the last complete generation. The next install removes any abandoned staging caches. **Remove** unregisters the worker and deletes the deployment’s caches. Browser storage eviction or manually clearing site data can remove offline access.

The service worker serves the pinned runtime from the installed cache. Online navigation loads current site files so the user can see available updates. Disconnected navigation restores the installed shell. The worker never caches recordings, API responses or copilot payloads. Other detectors and the studio segmenter need separate downloads.

## Security model

- **Content-Security-Policy** in `index.html` and `studio.html`. Scripts load from `'self'` and jsDelivr. `'unsafe-eval'` is there for TensorFlow.js, which builds functions from strings, and `'wasm-unsafe-eval'` for MediaPipe. Connections go to `'self'`, jsDelivr, and `storage.googleapis.com`, which carries the model files; that also blocks MediaPipe's usage logging. No inline scripts, `object-src 'none'`, and `form-action 'none'`.
- **Local server**: a `Host` allowlist (DNS rebinding), the origin allowlist on the WebSocket, `nosniff`, `no-referrer`, `X-Frame-Options: DENY`, a Permissions-Policy, and COOP. JSON-only copilot endpoints (415) with a body cap (413) and two calls in flight (429).
- **Copilot** removes old saved keys and standing attachment consent on startup. Keys and new messages remain in tab memory until reload. Previously saved text can be removed with Clear. The preview shows the relay host, provider, model, system instructions, current question and selected labels. Optional history starts unchecked for every send. A single captured JPEG is used for both preview and transport. Cancelling also consumes the still selection. The workspace blocks still attachments while privacy mode is enabled. The relay uses the key to authenticate to the selected provider and redacts it from provider errors.
- Model output is rendered with text nodes only. Links must be `http(s)` and open with `noopener noreferrer`.

## Verification

The [disconnected request trace](offline-requests.json) records three covered samples on the GPU worker. Its four external asset URLs were satisfied by the installed runtime while the browser context was offline. There were no upload or API requests. The opt-in command below requires Chrome, FFmpeg, Python Playwright, pytest and network access for the initial pinned assets. It runs against a temporary Pages subdirectory. It cancels a download, installs the package, upgrades an outdated revision, rejects an altered update, disconnects, reloads, analyzes a freshly encoded file and removes the package. The trace records browser request events including cached URL lookups. Copilot tests intercept every send with a synthetic relay.

```sh
TEST_OFFLINE=1 OFFLINE_TRACE=/tmp/offline-requests.json python -m pytest -q tests/test_privacy_browser.py
```

- `pytest`: API, WebSocket, detector, mock model, tracker fixtures, security headers, and copilot request shapes and SSE parsing. No network, no weights.
- `npm run test:js`: syntax-checks every module, then Node tests for the tracker (sharing the Python fixture), glide, colours and contrast, settings migration, Markdown safety, the SSE parser, palette scoring, label placement, and studio mask logic.
- `npm run test:e2e` runs browser and simulated server projects. The [extended checks](REVIEW.md#reproduce-the-checks) cover the staged release, real inference, offline recovery and resource cleanup. The phone-sized tests use emulation.
