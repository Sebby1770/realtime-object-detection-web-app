// Classic worker so the pinned MediaPipe loader can use importScripts for WASM.
// Exactly one request is in flight. Always release the transferred frame.
let detector;
self.onmessage = async ({ data: { token, bitmap, confidence } }) => {
  try {
    if (!detector) {
      const { engineById } = await import("../engines/registry.js");
      detector = engineById(token.engineId);
    }
    if (detector.id !== token.engineId) throw new Error("Unexpected detector change.");
    const detections = await detector.detect(bitmap, { confidence });
    self.postMessage({ token, detections, delegate: detector.delegate });
  } catch (error) {
    self.postMessage({ token, error: error.message || "Worker inference failed." });
  } finally {
    bitmap.close();
  }
};
