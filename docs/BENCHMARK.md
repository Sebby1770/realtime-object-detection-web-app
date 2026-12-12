# Reproduce the bottle review

Run these commands at the repository root with Node.js 22 or newer. The scorecard and tests use checked-in observations and work offline.

```sh
node scripts/evaluation.mjs
node --test tests/rules.test.js tests/evaluation.test.js
```

## What the example proves

The [42-second video](../static/samples/bench.mp4) pans across the existing [kitchen photograph](../static/samples/kitchen.jpg) at 25 frames per second. A black overlay interrupts one visit. The [scripted schedule](../tests/fixtures/bench-labels.json) sets the motion and labels before inference. It specifies the first and last supported sample on a 5 Hz grid. The clip is synthetic and uses one photograph. It cannot estimate performance on a new camera or production line.

The [recorded scan](../static/samples/bench.json) includes the actual EfficientDet Lite0 outputs, frame times, model identifier, source fingerprint and timing profile. Chrome decoded 210 distinct presentation timestamps. The scanner marked 26 uniformly black frames as occluded before inference and ran the detector on the remaining 184. The detector kept candidates down to 5% confidence. The rule uses a score of at least 35% and checks the centre of each bottle in a rectangle from (25%, 8%) to (55%, 63%) of the image.

| First to last sample | Observed span | Longer than 5 s | Longer than 8 s |
| --- | ---: | --- | --- |
| 2.0–5.2 s | 3.2 s | Below | Below |
| 8.0–14.4 s | 6.4 s | Match | Below |
| 17.0–29.0 s | 12.0 s with a blackout | Needs review | Needs review |
| 30.0–39.6 s | 9.6 s | Match | Match |

The hidden bottle stays inside the scripted zone between 19.4 and 24.6 seconds. A viewer cannot verify continuity during those 5.2 seconds. The automatic result abstains, and the scorer counts that abstention as a miss. At the five-second setting there are two true positives, one false negative and zero false positives. Recall is 2/3, precision is 2/2, coverage is 184/210 and review burden is 1/4. Both automatic matches land exactly on their scripted sample boundaries. This single recording provides too little information for a recording-level confidence interval.

### Timing and ambiguity

- Two consecutive inside detections confirm entry, backdated to the first. Two consecutive clear samples close a visit at the last inside sample. A one-percent inset for entry and outset for exit reduce boundary jitter. The margin shrinks for small zones.
- Visit duration is the difference between the first and last source timestamps, in integer microseconds. Each boundary is sampled every 0.2 seconds in this example. Exactly five seconds stays below a strict five-second limit.
- One internal dropout can be bridged between consistent observations. A dropout within one sample of the threshold, multiple missing samples, a flagged obstruction or camera cut, overlapping objects and unscanned spans touching a visit require inspection. A fully unscanned section stays visible as a coverage gap even when no visit can be inferred.
- The rule measures occupancy by class. It cannot verify object identity. The scanner detects nearly uniform frames, so a partial obstruction or a visually complex camera cut can go unnoticed. Two empty detections are an operational exit criterion and can still be wrong.

## Rebuild the fixture

The original run used Python 3.13, FFmpeg 9.0.2 with libx264, the Python Playwright package 1.64.1 and Google Chrome 158.0.8127.108. Install the optional Playwright package in a separate environment. Chrome must be installed on the machine. Rendering uses FFmpeg alone. Indexing launches a temporary loopback server and fetches the model and runtime from their configured origins in a fresh browser context.

```sh
python3 -m pip install playwright
python3 scripts/build_bench.py
python3 scripts/build_bench.py --index
node --test tests/evaluation.test.js
node scripts/offline-manifest.mjs
```

The first two script invocations overwrite the example video and scan respectively. Re-indexing the existing video only requires the second invocation. Different encoders can change the bytes. If the source fingerprint changes, inspect the motion and labels before updating the fixture fingerprint. The tests check the exact video hash, presentation times, gaps and decisions. A new run will have a different ID and timings and may produce different model scores.

## Ten-minute performance run

Generate the longer input outside the repository. This variant scales and pads the same pan to 1280 × 720 with square pixels and holds the final out-of-zone scene until 600 seconds. Repeated static frames make this an easy decode workload. Storage is disabled.

```sh
python3 scripts/build_bench.py --long /tmp/rtd-bench-720p.mp4
python3 scripts/build_bench.py --benchmark /tmp/rtd-bench-720p.mp4 > /tmp/benchmark.json
```

Add `--save-run /tmp/run.json` to the benchmark command to retain the complete observation log alongside the timing output. The benchmark indexes the local file once at 5 Hz using a 640-pixel analysis width. It then alternates the limit between eight and five seconds 100 times. The interval timer surrounds the pure rule evaluation. Timeline rendering, interaction and painting are outside that timer. The [raw run](benchmark-720p.json) includes each slot's elapsed time in milliseconds, each edit time, match counts, the scan profile and both the file SHA-256 and the app's chunked fingerprint.

### Measured on one Apple M4 Pro

On macOS 27.2.1 with Chrome 158.0.8127.108, the GPU worker scanned the ten-minute synthetic file in **116.23 seconds** (5.16× real time). Wall time including input setup was 116.41 seconds. The scan used a fresh browser context. A second local benchmark ran concurrently for part of that interval. The table describes one pass on this device.

| Measurement | Recorded value |
| --- | ---: |
| Planned slots visited | 3,000 / 3,000 |
| Valid detector observations | 2,974 / 3,000 (99.13%) |
| Blackout slots marked unknown | 26 |
| Estimated timestamps | 0 |
| Inference p50 / p95 | 16.1 / 21.9 ms |
| Evaluator p50 / p95 across 100 edits | 0.4 / 1.5 ms |
| Additional detector calls during edits | 0 |
| Edits with the expected automatic match count | 100 / 100 |

The [second pass](benchmark-720p-repeat.json) scanned the same file in 117.56 seconds. It produced the same 2,974 valid observations and the same four visit outcomes. Its 100 rule edits took 0.3 ms at p50 and 0.5 ms at p95. Both runs used the same device and source, so they count as repeated timing measurements on one input.

The same four visits appear in the short and long versions. The larger coverage fraction follows from adding 558 seconds of unobstructed footage. An early render applied the blackout before padding. Colour differences in the borders prevented the uniform-frame test from recognizing the interruption, splitting one unknown visit into two short visits. The final renderer applies the blackout to the entire padded frame and forces square pixels. This failure illustrates why uniform-frame detection alone cannot establish visibility.

### Repeat validation and startup costs

A [third scan](benchmark-720p-validation.json) on the same M4 Pro and source SHA-256 visited all 3,000 slots in 100.73 s, or 5.96× real time. The file was analyzed at 640 × 360. Wall time including setup was 100.88 s. The GPU worker kept queue depth at one. Inference p50 was 15.3 ms and p95 was 19.1 ms. A live-camera endurance check ran concurrently. All three scans produced the same four outcomes and coverage. The run-to-run spread does not establish a speedup from any individual change.

The [validation UI trace](benchmark-ui-validation.json) measured 147.3 ms from local selection to a paint opportunity for the prepared clip on first open. Across 30 more opens, p50 was 67.3 ms and p95 was 84.2 ms. For 100 rule edits on the long index, p50 was 33.3 ms and p95 was 34.2 ms with no extra detector calls or failed edits. These UI timings include animation callbacks. They are separate from the pure evaluator and actual physical display latency.

A [fresh Chrome session](cold-start.json) loaded the kitchen still with the browser cache disabled and service workers blocked. The first correct bottle overlay reached a paint opportunity 1,767.1 ms after navigation. The engine load took 1,430.2 ms including runtime and weight requests. First inference took 222.7 ms. The earlier instrumentation trial reached 2,933.6 ms. Network conditions were uncontrolled. These individual trials cannot estimate a population percentile. Reproduce with `python scripts/cold_start.py` while the browser workspace is serving on port 8000.

[Twenty lifecycle runs](review-cycles.json) used the real video decoder and a scripted detector with deliberately delayed replies. They released 40 object URLs, disposed 40 video elements, terminated 20 workers and reported no unexpected requests or page errors. A second pass produced identical results. This exercise isolates resource ownership from model speed.

### Thirty-minute live run

The [raw trace](soak.jsonl) records 60 snapshots taken about 30 seconds apart. Chrome on the M4 Pro used a synthetic camera stream and the real EfficientDet Lite0 browser detector. The preview reported 8 detections/s at each snapshot. Three consecutive ten-minute reviews sampled at five slots/s. All 9,000 slots were usable, with no skipped slots. Each run’s final capture-to-animation-callback p95 was 30 ms, 31 ms and 33 ms respectively. This measures the opportunity to paint the result. It does not include physical camera or display latency.

The largest sampled JavaScript heap was 29.9 MiB. The observer counted 22 long tasks, with a maximum of 211 ms. Samples exclude GPU and native allocations. The script verified that every camera track ended, the source detached and no uncaught page error occurred. These measurements establish behavior during this session only. The trace began on the development build **before** the final overlay, accessibility and report changes. The later build passed the separate 20-cycle resource test and the simulated disconnect and privacy checks.

To repeat, run `python3 -m app --browser` and then `python3 scripts/soak.py > /tmp/soak.jsonl` from a second terminal. The default run takes 30 minutes. Keep the raw trace and compare skipped counts, elapsed times and heap snapshots alongside the exit status.

## Score an independent test set

Freeze the detector and rule first. Separate development and evaluation by recording day or camera setup. Have two independent reviewers label the held-out recordings and resolve disagreements before comparing against the model. A pilot can start with 30 development and 30 separate evaluation recordings, three setups and at least 100 positive and 100 negative or empty cycles in the evaluation set. Collect additional recordings if the intervals remain too wide.

Supply alternating pairs of exported review JSON and adjudicated label JSON. Each source fingerprint may occur only once per scorecard.

```sh
node scripts/evaluation.mjs report-a.json labels-a.json report-b.json labels-b.json > scores.json
```

Use the [label file](../tests/fixtures/bench-labels.json) as a template. Give each recording an `id`, `setup`, exact `fingerprint` from the source manifest, a frozen `rule` with `sampleHz`, and a nonempty `cycles` array. Each cycle has integer `startUs` and `endUs` bounds and a boolean `positive`. Include empty windows as negatives. For a positive, use the labeled exception's boundaries. Optional `correctionSec` and `rejected` values record observed manual work. Omit missing data. The synthetic clip's `obstruction` field is only needed by its renderer.

The scorer replays the observation log with the exported rule, excluding reviewer overrides. It validates the source fingerprint and frozen rule, then matches by class and zone with temporal intersection over union of at least 0.5. Assignment maximizes the number of eligible one-to-one pairs, breaking ties by summed overlap. Duplicate automatic alerts count as false positives. A missed or unresolved positive reduces recall. Boundary errors use matched pairs and nearest-rank p95. False alerts per hour use the full recording duration. Coverage divides valid observations by planned slots, including any unfinished tail. Review burden counts labeled cycles overlapping a review event, once per cycle.

The output includes pooled and per-setup counts and metrics, missed positive bounds, correction times and 95% percentile intervals from 2,000 seeded whole-recording resamples. Undefined metrics are `null`. Each interval reports how many resamples had a valid denominator. Repeated frames from a single source do not count as independent observations. For the separate reviewer workflow experiment see [the paired study](STUDY.md).


The `pilot` section reports the minimum sample-count check separately from the point-estimate targets. The proposed targets are at least 95% recall, 90% precision and 99% coverage, at most 0.5 seconds p95 error at each boundary and at most 15% review burden. A point estimate cannot establish that an interval clears a target. Verify the sampling design, independence, holdout and adjudication separately.
