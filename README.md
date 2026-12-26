# Realtime Detection

**[Open Image Atlas](https://sebby1770.github.io/realtime-object-detection-web-app/?atlas=flowers)** · [Explore satellite imagery](https://sebby1770.github.io/realtime-object-detection-web-app/?atlas=earth) · [Watch the 24-second demo](docs/image-atlas.mp4) · [Launch the detector](https://sebby1770.github.io/realtime-object-detection-web-app/)

Find photos by example, refine the results and turn your choices into a classifier that runs in the browser. Start with 390 flower and satellite images or bring your own photos. No account or server setup is required.

[![Image Atlas displaying a visual map of 150 flower photographs, the query tulips and six ranked matches](docs/screenshots/atlas.jpg)](https://sebby1770.github.io/realtime-object-detection-web-app/?atlas=flowers)

## Teach a visual search what you mean

1. Pick a tile, then move the slider between **Features** and **Colour**. The map rearranges, and the results update using the full image vectors.
2. Mark results with **+** or **−**. Select **Compare** to see the effect on the remaining images. [Five choices bring five tulip photos to the top](https://sebby1770.github.io/realtime-object-detection-web-app/?atlas=flowers#i=127&c=0&yes=128%2C125%2C131&no=7%2C64&view=compare). [This sunflower search gets worse](https://sebby1770.github.io/realtime-object-detection-web-app/?atlas=flowers#i=107&c=0&yes=113%2C91%2C101%2C98&no=147&view=compare).
3. Open **Train in Model Lab** to use your choices as a two-class dataset. Test on fresh photos or a live camera and download the resulting weights.

| [Compare with and without feedback](docs/IMAGE_ATLAS.md) | [Search the Earth collection](https://sebby1770.github.io/realtime-object-detection-web-app/?atlas=earth) |
|---|---|
| ![Same five slots change from one tulip to five](docs/screenshots/atlas-comparison.jpg) | ![EuroSAT land cover images organised by visual similarity](docs/screenshots/atlas-earth.jpg) |

**Try your own images.** Import up to 300 photos or select **Index detected photo objects** to search individual crops. Drop a single new photo to use it as a query. Download a PNG contact sheet or a CSV ranking. Personal searches stay local. [Read the Image Atlas guide](docs/IMAGE_ATLAS.md).

## How well does search work?

Every image takes a turn as the query. Precision@5 measures how many of the first five results share its dataset class, averaged across all queries.

| Collection | Queries | Colour only | MobileNet | Before feedback¹ | After feedback¹ |
|---|---:|---:|---:|---:|---:|
| [Flowers](docs/FLOWERS.md) | 150 | 38.0% | 64.5% | 52.8% | 72.0% |
| [EuroSAT](docs/EARTH.md) | 240 | 48.2% | 66.2% | 54.5% | 71.2% |

¹ The last two columns compare the same remaining candidates after a simulated reviewer marks the first five results using their true class labels. This measures a controlled experiment. Individual preferences can differ. [Review the method, per-class scores and failure cases](docs/ATLAS_BENCHMARK.md).

## Learn to recognise land cover

[Train on Earth](https://sebby1770.github.io/realtime-object-detection-web-app/?learn=earth) to classify ten types of terrain. The default run gets **44 of 50 held-out tiles** right. Across ten splits the classifier averages 85.2% accuracy against a nearest-centroid baseline of 83.2%. Nearby tiles can share terrain, so these results do not establish performance in new regions. [View the training screen](docs/screenshots/earth-lab.jpg) · [Reproduce the experiment](docs/EARTH_BENCHMARK.md)

## Investigate a flower prediction

**[Train a model in your browser](https://sebby1770.github.io/realtime-object-detection-web-app/?learn=demo)** · [Use your camera or photos](https://sebby1770.github.io/realtime-object-detection-web-app/?learn=custom) · [Watch the 21-second walkthrough](docs/model-lab.mp4) · [Read the experiment guide](docs/MODEL_LAB.md)

**Why did the model call this daisy a sunflower?** Train on 120 flower photos, test on 30 unseen ones and open **Evaluate → Mistakes**. The first error is a daisy. Select **Explain prediction** to see which regions change the score when you cover them up.

[![Model Lab after training, with a feature map of 150 flower photos, a daisy prediction and learning curves](docs/screenshots/model-lab.jpg)](https://sebby1770.github.io/realtime-object-detection-web-app/?learn=demo)

## Train, test and inspect an image classifier

- **Teach your own classes.** Add photos, take camera shots or send reviewed object crops from Annotation Studio. Each source photo, recording or camera session stays on one side of the split.
- **Follow training.** A frozen [MobileNet V3 Small encoder](https://ai.google.dev/edge/mediapipe/solutions/vision/image_embedder) extracts 1,024 features per photo. The browser fits a class-balanced softmax classifier and compares it with a nearest-centroid baseline.
- **Investigate mistakes.** Select any confusion matrix cell to see its photos. Compare nearby training examples, scrub the loss curve and test how masking 36 regions affects a prediction.
- **Use the model.** Try a new photo or a live camera. Save learned weights to JSON, load them in another tab or download an experiment report. The classifier assigns one of your labels to a square crop. The detector finds the boxes.

| [Review held-out mistakes](docs/MODEL_LAB.md#investigate-a-mistake) | [Inspect the effect of masking](docs/screenshots/model-explain.jpg) |
|---|---|
| ![Confusion matrix and a mislabelled daisy](docs/screenshots/model-evaluation.jpg) | ![Amber areas indicate a lower sunflower score when masked](docs/screenshots/model-explain.jpg) |

**Measured results.** The default run scores 100% on its training photos and **70% on held-out photos** (21/30, macro F1 0.710). The baseline also gets 21 right. Across ten overlapping splits both methods average 73.3%. The learned model ranges from 63.3% to 90%. These are results on a small [TensorFlow Flowers subset](docs/FLOWERS.md). [Review the benchmark and errors](docs/FLOWER_BENCHMARK.md).

Reproduce the results offline with Node.js 22 or newer. The repository includes precomputed features. The same training code runs in the browser and the CLI.

```sh
npm run benchmark:ml
node scripts/train-flowers.mjs --model flowers-model.json
```

## Count crossings in a video

**[Open Motion Lab](https://sebby1770.github.io/realtime-object-detection-web-app/?motion=junction)** · [Watch the 19-second demo](docs/motion-lab.mp4) · [Open the detector](https://sebby1770.github.io/realtime-object-detection-web-app/) · [Edit labels](https://sebby1770.github.io/realtime-object-detection-web-app/?annotate=coast)

How many vehicles passed the crossing? Draw a line across the road, inspect the paths and replay any crossing. Try the simulated street immediately, or open your own recording for analysis in the browser.

[![Motion Lab showing traffic on a four-lane avenue, a counting line, 20 crossings in each direction and the event timeline](docs/screenshots/motion.jpg)](https://sebby1770.github.io/realtime-object-detection-web-app/?motion=junction)

1. Open [Junction](https://sebby1770.github.io/realtime-object-detection-web-app/?motion=junction#frame=60). The line spans both pavements and four traffic lanes. **40 crossings** occurred in 30 seconds, 20 each way. These are simulated objects with known positions.
2. Drag both ends of the lime line inside the kerbs. The [road-only view](https://sebby1770.github.io/realtime-object-detection-web-app/?motion=junction#line=0.5,0.25,0.5,0.75&frame=60) counts **32 vehicles** and excludes eight people. Swap directions to reverse the meaning of A and B.
3. Select a row in **Crossing log** and press **Replay** to see the seconds around it. **Paths** shows where objects travelled. **Density** highlights locations with more sampled object centres. The two colours on the timeline show A above and B below.
4. Scrub to a time, then choose **Set start** or **Set end**. The range limits the totals, map, replay and exports. The direction selector filters the log only. Share the example with its line, class, view, range and current sample using the link button.
5. **Export** saves a [printable HTML report](docs/junction-report.html), CSV or JSON. The report draws up to 80 tracks and lists up to 250 events. Totals and data exports include every selected crossing. To save a labelled frame, use the camera icon beside playback controls.

| [Watch the camera pan](https://sebby1770.github.io/realtime-object-detection-web-app/?motion=bench#from=3&to=95&frame=26&layer=density) | [Try the mobile layout](https://sebby1770.github.io/realtime-object-detection-web-app/?motion=junction#frame=60) |
|---|---|
| ![Density of bottle detections from a panning camera](docs/screenshots/motion-density.jpg) | <img alt="Motion Lab on a phone with a draggable line and crossing counts" src="docs/screenshots/motion-mobile.jpg" width="215"> |

**Try your own recording.** Select **Open video** inside Motion Lab. EfficientDet-Lite0 runs locally at five samples per second of footage. The first scan downloads the browser model. You can switch between the latest scan and the examples until you close the lab. To reuse an index from **Review**, finish indexing there and press **G**. The lab uses its own player and preserves the review position.

**What a crossing means.** An object centre must pass through the drawn segment and clear a small band on either side. The same object can cross repeatedly. These are estimates in image coordinates. A fixed camera works best. In the [kitchen example](https://sebby1770.github.io/realtime-object-detection-web-app/?motion=bench), the bottle stays still while the camera pans. The stored detections yield eight crossings at 35% confidence, with 184 of 210 samples usable. Gaps break tracks. Fast motion, occlusion, detector errors and nearby similar objects can cause missed or incorrect matches.

## Review labels and export a dataset

[Open Annotation studio](https://sebby1770.github.io/realtime-object-detection-web-app/?annotate=coast) · [Watch the label editor](docs/annotation-studio.mp4)

The detector thinks the yellow camper is a truck. Fix its label, see how that changes the scorecard, then download the reviewed boxes for training. The five sample photos and 42-second video work without a camera, account or model download.

[![Annotation studio showing a yellow camper, a cyclist and a dog. The selected truck prediction is ready to edit.](docs/screenshots/annotate.jpg)](https://sebby1770.github.io/realtime-object-detection-web-app/?annotate=coast)

1. Open [Coast](https://sebby1770.github.io/realtime-object-detection-web-app/?annotate=coast). At the default threshold, the editor selects **truck** with 40% confidence. Enter **camper** under **Class name** and press Enter.
2. Drag a box or its handles to refine the location. Use **Draw box** to add a missing object. Press **O** to check the initial predictions, then press **O** again to resume editing.
3. Check the other boxes and choose **Mark reviewed**. Open **Scorecard** to compare your labels with the original detector output. Three of four predictions agree on both class and location. At 45% confidence the erroneous truck drops out, while the missing camper still counts against recall.
4. Choose **Export**. The ZIP contains only reviewed images’ labels in COCO JSON and YOLO text format, plus the class mapping. Image files are opt-in. A reviewed image with no boxes is a valid negative example.

| [Inspect the scorecard](docs/screenshots/scorecard.jpg) | [Start from the review queue](docs/screenshots/idle.jpg) |
|---|---|
| ![Precision, recall and F1 across confidence thresholds after correcting the camper label](docs/screenshots/scorecard.jpg) | ![The detection monitor and review queue ordered by the weakest suggestion in each photo](docs/screenshots/idle.jpg) |

The scorecard measures agreement with your reviewed boxes. Accepting suggestions unchanged can inflate results. Use independently labelled test data to measure model accuracy. The **Try** button explores the best F1 on the reviewed examples only. It leaves detector settings unchanged.

- **Photos** — Open one or more photos, wait for analysis, then press **A**. The queue puts unreviewed images first and orders them by their lowest-confidence suggestion. It shows up to five images. Use the editor’s image strip or arrows to reach the rest.
- **Video** — [Search for bottles](https://sebby1770.github.io/realtime-object-detection-web-app/?demo=bench#find=bottle), then choose **Label frames**. Each matching interval supplies its highest-scoring sample. Longer result sets use **Label this page** for up to nine images at once.
- **Resume** — Use **Export → Save project** before reloading or replacing media. Reopen the same files and choose **Restore project**. Photos can be in a different order. The project holds edited labels, coordinates, review status and source fingerprints. Keep your originals.
- **Output sizes** — Uploaded photos use the analysed resolution, up to 2,048 pixels on the long edge. Video frames use the index resolution. Choose **Include unblurred JPEG images** to get matching source images with numbered filenames. ZIP downloads are limited to 256 MiB. Use **Download annotated PNG** for a single image with visible labels.

[Mobile editor](docs/screenshots/annotate-mobile.jpg) · [Mobile detector](docs/screenshots/mobile.jpg) · [Video walkthrough](docs/bench-review.mp4) · [Review report](docs/screenshots/report.jpg) · [Benchmark](docs/BENCHMARK.md)

## Search objects

| [Find a bicycle without a dog](https://sebby1770.github.io/realtime-object-detection-web-app/#find=bicycle&without=dog) | [Play both bottle sightings](https://sebby1770.github.io/realtime-object-detection-web-app/?demo=bench#find=bottle) |
|---|---|
| ![Five sample photos and their matching labels](docs/screenshots/search.jpg) | ![Bottle search with two matching intervals and playback controls](docs/screenshots/matches.jpg) |

Press **/** or select **Search objects**. Choose a label or type it and press **Enter**. Pick **All** to require every selected label or **Any** for alternatives. The minus button excludes a label. Set **Per label** to **2+** to find two instances of the same object in a photo or sampled frame.

In the video example, **bottle** at 35% matches 184 of 210 sampled frames. The view is blocked from 19.4 to 24.6 seconds, so the app returns two intervals. Select a result to inspect its strongest frame. **Play matches** starts at the beginning of the selected interval and skips to the next match. The timeline underneath still shows the separate zone and dwell-time review.

- **CSV** exports every result, including those on other pages. **Captions** downloads a WebVTT track for the matching intervals. Each cue describes the representative frame. Boundaries follow the sampling rate.
- **Copy link** shares the filters for a built-in example. It is unavailable for your own media.
- **Reset** clears the search filters. Opening a photo restores the full monitor view with your existing detection settings.

## Try the workspace

Open [Realtime Detection](https://sebby1770.github.io/realtime-object-detection-web-app/) in your browser. With the default browser engine, all five gallery photos start with saved EfficientDet-Lite0 results. You can explore them without a camera, API key or model download. **Coast** and **Boulevard** are AI-generated scenes. The predictions come from the detector. On Coast, the model calls the camper a truck at 40% confidence. **Run detection** analyses the current photo again with your selected engine.

1. Start **Object tour** on the photo. Use the arrows to step between detections and see their sizes in pixels. Reduced motion starts the tour paused and skips the animated zoom.
2. Close the tour and press **C** to compare the original with the overlays. Drag the divider, then press **Escape**. On Coast, raise confidence to 50% to hide the truck prediction. Return it to 35% or select **Boulevard** and try 90% to isolate the car.
3. Select an object on the photo or in **Detections**. Save the crop as a PNG or use the bookmark to pin it. Choose **Workspace** in the scene library and pin the laptop too.
4. Open **Collection** and choose **Download contact sheet**. The sheet includes the crops, labels, dimensions and scores. Source filenames stay out of the image.

| [Guided object tour](docs/screenshots/tour.jpg) | [Before and after](docs/screenshots/compare.jpg) |
|---|---|
| ![Zoomed view of the dog with confidence and pixel size](docs/screenshots/tour.jpg) | ![Draggable divider between the original and the detections](docs/screenshots/compare.jpg) |
| [**Inspect a crop**](docs/screenshots/detail.jpg) | [**Compare pins across scenes**](docs/screenshots/collection.jpg) |
| ![Car crop and download controls](docs/screenshots/detail.jpg) | ![Object collection ready to export](docs/screenshots/collection.jpg) |

## Run the prepared example

Select **Bench review** under the image or [open the prepared review](https://sebby1770.github.io/realtime-object-detection-web-app/?demo=bench). To launch straight into the example from a fresh checkout, use `python3 -m app --demo`.

![Prepared bottle review with a marked zone, four visits and a striped gap in the timeline](docs/screenshots/review.jpg)

**Which visits lasted longer than five seconds? What changes if the limit is eight?**

1. Select **First sample** and **Last sample** for the 6.4-second visit. The first supported frame is at 8.0 s and the last at 14.4 s.
2. Choose **8 s**. The 6.4-second visit drops below the limit, the 9.6-second visit still matches, and the app shows the change and scan count.
3. Inspect the striped gap at 22 s. The view is blocked for 5.2 s. Add a note, mark **Unresolved** and save the [HTML report](docs/example-review.html) or JSON in **Evidence & handoff**.
4. Choose **Try my video** to index your own file, or **Run a live test** to try a camera. Use **Saved runs & rules** to carry the rule across sources.

The 42-second example is a scripted pan over a kitchen photograph with real EfficientDet Lite0 predictions. It has **two automatic matches, one below-limit visit and one uncertain visit** at five seconds. The scorecard counts the obscured positive as a miss. [See the failure case and limitations](docs/REVIEW.md#where-it-can-be-wrong).

## What the measurements show

| Question | Observed result on an Apple M4 Pro in Chrome | Evidence |
|---|---|---|
| How long until a new browser sees a detection? | 1.77 s in one fresh-profile test on the kitchen still, including network requests | [Cold trace](docs/cold-start.json) |
| How long does a ten-minute file take? | 100.7–117.6 s of scanning across three 720p fixture runs at five samples/s | [Method and raw timings](docs/BENCHMARK.md#ten-minute-performance-run) |
| What does a rule edit cost? | 34.2 ms p95 over 100 rendered edits in the validation run, zero extra detector calls | [UI timings](docs/benchmark-ui-validation.json) |
| Can a live review stay responsive? | Three ten-minute synthetic camera runs, 9,000/9,000 usable slots and 30–33 ms capture-to-callback p95 on a development build | [Endurance trace](docs/BENCHMARK.md#thirty-minute-live-run) |
| What did the detector miss? | 2/3 positive visits found, 2/2 predictions correct, 184/210 samples usable on the short example | [Scorecard](docs/bench-scorecard.json) |

The long input holds the final scene after the scripted action. These measurements describe one synthetic workload and one machine. The [review guide](docs/REVIEW.md) covers device testing, privacy, failure handling and recovery. The [pilot protocol](docs/STUDY.md) defines how to measure time to a correct handoff on independent footage.

### Prepare a meeting kit

Run `python3 scripts/package_demo.py demo.zip` to bundle the browser examples, both walkthroughs, the sample video, printable reports and review JSON. Extract the folder, then run `python3 "Open demo.py"` inside it. The prepared review works without the network. Use the normal launcher on a stable port for saved runs, and install the offline model before scanning new media without a connection.

## More ways to use it

- **Detect and track** objects from 80 COCO classes on a camera, local video, photos or the built-in desk, kitchen and street scenes. Choose a [browser or server engine](#engines).
- **Watch zones** with optional audio cues and entry stills. Inspect latency, density, the heatmap, the scene diary and session history.
- **Prepare a video call** in Studio with person masks, background replacement, blur, lighting effects, auto-framing, a name plate and a photo booth. Share a clean-feed window, record WebM or connect to OBS with the local server.
- **Ask a copilot** about the scene through the optional local relay. Review each request before sending. Replies stay in the panel.

| Image review | Studio |
|---|---|
| ![Desk and kitchen photos with bounding boxes and the review queue](docs/screenshots/desktop.jpg) | ![The street scene with the person masked in Studio](docs/screenshots/studio.jpg) |


## Review local media

- **Video.** Drop a clip on the monitor or choose **Open video**. The first frame stays paused while the engine loads. Press **Play**, drag the playhead to inspect a particular moment, or select **Replay** at the end. Video support depends on the codecs your browser can decode.
- **Images.** Choose **Open images** or drop several image files together. Select a thumbnail to see its bounding boxes and confidence scores. Class and confidence changes reuse the current engine’s results. Changing engines checks the batch again. **Retry failed** checks the files that encountered an error.
- **Export.** **Save frame JSON** downloads the current detection result. **Save batch JSON** in **Image review** downloads the whole batch in input order, including any errors. Each result gives the pixel dimensions its boxes refer to. Uploaded photos are scaled to a maximum long edge of 2048 pixels for analysis.

## Run it locally

```bash
git clone https://github.com/Sebby1770/realtime-object-detection-web-app.git
cd realtime-object-detection-web-app
```

### In the browser only

From the checkout, start the browser workspace with Python 3.11 or later. This mode uses only the standard library.

```bash
python3 -m app --browser
```

Open [localhost on port 8000](http://127.0.0.1:8000). If port 8000 is busy, use `python3 -m app --browser --port 0` and open the printed address. Without a local server, it runs EfficientDet through MediaPipe in the tab, or COCO-SSD where MediaPipe cannot start.

### With the local server (YOLOv8, virtual camera, copilot)

```bash
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
python -m app
```

Open [the local workspace](http://127.0.0.1:8000). Ultralytics can download `yolov8n.pt` on first use. The server warms up in the background. Browser inference remains the default. Choose the server in **Detect** and confirm the destination before sending frames. Keep weights out of Git.

To try the server without Ultralytics or a GPU, run it with a simulated detector:

```bash
python -m app --mock
```

`python -m app --help` lists `--host`, `--port`, `--reload`, `--mock`, `--browser` and `--demo`.

### Use it as your camera

1. Choose **Invisible**, or the **Call** look. Step out of frame once, or press **Capture background** (`B`).
2. Press **Open clean feed** and share that window in Zoom, Meet, Teams, or Discord. Keep the main window visible while you share, because browsers slow down background tabs.
3. Photo Booth, FaceTime, QuickTime, and Zoom's camera picker need a camera device. Install [OBS](https://obsproject.com/) once, then:

```bash
pip install -r requirements-virtualcam.txt
```

Turn on **Send to virtual camera** and pick **OBS Virtual Camera** in the other app. OBS can also read `http://127.0.0.1:8000/api/studio.mjpg` as a media source.

## Engines

| Engine | Runs in | First download | Good for |
|---|---|---|---|
| MobileNet V3 Small | Browser (MediaPipe on CPU) | Bundled demo features, 4.1 MB weights plus runtime for new images | Train and test classifiers in Model Lab |
| EfficientDet-Lite0 | Browser (MediaPipe) | about 21 MB | Default detector, indexed replay and verified offline installation |
| EfficientDet-Lite2 | Browser (MediaPipe) | about 26 MB | Alternative model for comparing results on a new scan |
| COCO-SSD Lite | Browser (TensorFlow.js) | about 19 MB | Browser fallback if MediaPipe cannot start |
| YOLOv8n | Selected FastAPI host | about 6 MB of weights | Optional server inference with timed readiness and per-frame receipts |

MediaPipe tries the GPU first and can use the CPU. A failed browser engine cannot opt you into a server upload. The prepared scan is tied to its original engine. Choose **New scan** to run a different one.

## Privacy

| Path | Data that leaves the tab |
|---|---|
| Image Atlas | Built-in collections have precomputed features. Personal images, object crops and new queries remain in this tab. Local searches have no share link. PNG and CSV exports can include pixels or file names. |
| Model Lab | Images, features and camera frames stay in memory in this tab. The browser fetches runtime and model files for new images. Exports contain class names and either weights or metrics. Enabling privacy clears personal training examples. |
| Motion Lab | Local scans use the browser. Closing the lab releases its temporary scan. Sharing is limited to the two built-in examples. Reports include a source name, settings and crossing metadata. Frame downloads include the underlying image. Privacy blur disables personal video in the lab. |
| Annotation studio | Edits and scores stay in the tab. Saving a project includes fingerprints and labels. Dataset downloads omit photos by default. PNGs and optional JPEGs contain original image content. Privacy mode disables the editor and hides the queue. |
| Object search | Filtering and thumbnail generation run locally. Private files have no share link. CSV downloads include source names. Enabling privacy hides search thumbnails. |
| Object collection | Up to 12 crops, each up to 1,280 pixels on its longest edge, stay in tab memory. Reloading, leaving the page, clearing the collection or enabling privacy discards the pins. Files already downloaded remain on your device. |
| Browser detector | App, runtime and model requests. Image and video analysis stays in the browser. **Install offline** verifies the shell and Lite0 assets before activation. |
| Server detector | After confirmation, the selected host receives still images or encoded frames. A remote host will receive those pixels. No URL flag or saved preference can grant upload consent. |
| Copilot | The selected provider receives the previewed request through the local relay. History, labels and a still are optional. Each still requires fresh approval. Keys and new messages live in tab memory until cleared or reloaded. |
| Review | Runs are temporary unless saved. Opt-in local checkpoints expire after seven days. JSON includes filenames, fingerprints, predictions, rule versions and notes. It excludes source pixels. Exporting a still or short silent clip requires a separate preview and save. |

Crops and the tour are available on still images. Privacy mode disables these tools and comparison. The same tools are unavailable while Studio transforms the source. Blur covers detected people and can miss people between samples. Server video preview uses previous detections, and server still detection receives original pixels. Blur blocks server indexing, original review media exports and copilot stills. Check the source and output before sharing anything sensitive. Cameras require HTTPS or loopback. [See the data flow and offline tests](docs/ARCHITECTURE.md#offline-installation).

## Keyboard

| Key | Action |
|---|---|
| V | Open Image Atlas |
| T | Open Model Lab |
| G | Open Motion Lab |
| Left / Right in Motion Lab | Step by sample. Hold Shift to jump between crossings. |
| I / O in Motion Lab | Set the range start or end at the current sample |
| Arrow keys on a line handle | Move by 1% of the frame. Hold Shift to move by 5%. |
| A | Open Annotation studio for a photo or batch |
| B / V / H in the editor | Draw a box, select objects or pan |
| Arrow keys in the editor | Move a selected box by one pixel, or ten with Shift |
| O / L in the editor | Compare original suggestions or toggle label captions |
| [ / ] in the editor | Previous or next image |
| ⌘Z / Ctrl+Z in the editor | Undo an edit. Add Shift to redo. |
| / | Search objects in the current photos or indexed video |
| ⌘K / Ctrl+K | Command palette |
| Space | Pause or resume detection |
| C | Toggle comparison. Use the left and right arrows to move by 1%, or hold Shift to move by 10%. |
| ← / → in Object tour | Step between objects and pause playback |
| Esc | Close the tour, comparison or selected object |
| S | Save a snapshot |
| F | Fullscreen monitor |
| Z | Draw a zone (Esc cancels) |
| D | Invisible on or off |
| B | Capture the background |
| P | Photo booth |
| M | Mirror the picture |
| 1–6 | Detect, Studio, Zones, Session, Copilot, Review |
| Arrow keys on the review timeline | Inspect the adjacent sample |
| ⌘↩ / Ctrl+↩ | Ask the copilot |
| ? | Shortcut sheet |

## Configuration

Environment variables for the local server:

| Variable | Default | Meaning |
|---|---|---|
| `YOLO_MODEL` | `yolov8n.pt` | Ultralytics weights to load |
| `YOLO_CONFIDENCE` | `0.35` | Default confidence |
| `YOLO_IMAGE_SIZE` | `640` | Inference size |
| `YOLO_MOCK` | off | `1` uses the simulated detector (same as `--mock`) |
| `YOLO_WARMUP` | on | Load and warm the model at startup |
| `YOLO_TIMEOUT_SECONDS` | `30` | Deadline for a prediction job |
| `ALLOWED_HOSTS` | `localhost,127.0.0.1,testserver` | Accepted `Host` headers (DNS-rebinding guard); `*` turns the check off |
| `WS_ALLOWED_ORIGINS` | `http://localhost:8000,http://127.0.0.1:8000` | WebSocket and CORS allowlist |
| `MAX_FRAME_BYTES` | `524288` | Largest WebSocket frame |
| `MAX_UPLOAD_BYTES` | `8388608` | Largest uploaded image |
| `MAX_BATCH_IMAGES` | `12` | Images per batch request; extra ones are reported as `skipped` |
| `MIN_FRAME_INTERVAL_SECONDS` | `0.06` | Per-connection frame-rate limit, enough for the 15-per-second setting |
| `MAX_WS_CONNECTIONS` | `4` | Concurrent detection sockets |
| `STUDIO_FRAME_BYTES` | `2097152` | Largest virtual-camera frame |
| `COPILOT_GROK_MODEL` | `grok-4.7` | Default xAI model |
| `COPILOT_OPENAI_MODEL` | `chat-latest` | Default OpenAI model |
| `COPILOT_ANTHROPIC_MODEL` | `claude-opus-5-5` | Default Anthropic model |

If you open the server from another device on your network, add its address to `ALLOWED_HOSTS` and the page origin to `WS_ALLOWED_ORIGINS`.

## Development

Use Python 3.11+ and Node.js 22+. The browser app loads plain ES modules without a build step.

```bash
python3 -m venv .venv
source .venv/bin/activate
python -m pip install -r requirements-dev.txt
npm ci --ignore-scripts
ruff check app tests scripts
python -m pytest -q
node scripts/offline-manifest.mjs --check
npm run test:js
npm run benchmark:ml
PLAYWRIGHT_CHROME=1 npm run benchmark:atlas
npx playwright install firefox webkit
PLAYWRIGHT_CHROME=1 npm run test:e2e
```

The last command uses installed Google Chrome for H.264 support. The Playwright tests start independent static and mock servers. Set `PW_STATIC_PORT` and `PW_SERVER_PORT` to unused ports if another suite is running. CI runs the Python and JS checks, Chrome workflows and a staged Pages smoke test without downloading YOLO weights.

After a shell change, regenerate the manifest with `node scripts/offline-manifest.mjs`. See the [architecture](docs/ARCHITECTURE.md), [extended checks](docs/REVIEW.md#reproduce-the-checks) and [benchmark](docs/BENCHMARK.md).

## License

MIT © 2026 Sebastian Forbes. The [flower photographs and credits](docs/FLOWERS.md) are covered by CC BY 2.0. The [EuroSAT subset](docs/EARTH.md) contains modified Copernicus Sentinel data. Saira is used under the SIL Open Font License (`static/fonts/OFL.txt`).
