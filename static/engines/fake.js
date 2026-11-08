/**
 * A deterministic engine for tests and demos (?engine=fake). No model download.
 *
 * Every call returns a person walking left to right across the frame (one
 * crossing every 60 calls), a cup that sits still, and a low-confidence
 * laptop that only shows below 35% confidence. That gives the end-to-end
 * tests boxes, tracks, zone entries and line crossings without a camera or
 * a CDN.
 */

export const FAKE_CYCLE = 60;

export function fakeDetections(width, height, call) {
  const t = (call % FAKE_CYCLE) / (FAKE_CYCLE - 1);
  return [
    { label: "person", confidence: 0.92, box: { x: width * (0.04 + 0.78 * t), y: height * 0.22, width: width * 0.14, height: height * 0.62 } },
    { label: "cup", confidence: 0.81, box: { x: width * 0.72, y: height * 0.64, width: width * 0.09, height: height * 0.13 } },
    { label: "laptop", confidence: 0.3, box: { x: width * 0.32, y: height * 0.5, width: width * 0.22, height: height * 0.2 } },
  ];
}

export function createFakeEngine() {
  let calls = 0;
  return {
    id: "fake",
    kind: "browser",
    label: "Test pattern",
    short: "Test pattern",
    description: "Scripted detections for tests and demos. No model, no download.",
    tags: ["Test"],
    get ready() {
      return true;
    },
    async load() {
      return this;
    },
    async detect(source, { confidence = 0.35 } = {}) {
      calls += 1;
      const width = source.videoWidth || source.naturalWidth || source.width || 640;
      const height = source.videoHeight || source.naturalHeight || source.height || 360;
      return fakeDetections(width, height, calls).filter((item) => item.confidence >= confidence);
    },
  };
}
