// SHA-256 of the uncompressed bytes. The MediaPipe files are pinned to the
// published npm tarball. Verify these independently when updating tasks-vision.
export const TASKS_VERSION = "1.1.1";
export const TASKS_ROOT = `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${TASKS_VERSION}`;
export const LITE0_URL = "https://storage.googleapis.com/mediapipe-models/object_detector/efficientdet_lite0/float16/1/efficientdet_lite0.tflite";
export const LITE0_SHA256 = "4b59100025bea1235a84c1038879a6cccc9f6c49f5e41144e91e74d99e780993";

export const EMBEDDER = {
  url:"https://storage.googleapis.com/mediapipe-models/image_embedder/mobilenet_v3_small/float32/1/mobilenet_v3_small.tflite",
  bytes:4117670, sha256:"bbbb4c51a55a53905af1daec995ca1aae355046f8839bb8c9f5ce9271394bc40",
};

const files = [
  ["vision_bundle.mjs", 156139, "qEkh4CMh5YJITB+BJtNEtfM7eR+gnGQKUuIO6GMgaPE="],
  ["wasm/vision_wasm_internal.js", 334128, "ZSIoaqMt2T7/F8PaACsGSVFvh6v+x6gLW/5cliXKpfg="],
  ["wasm/vision_wasm_internal.wasm", 13519922, "DhAaAQ4mLvjnjyLjyVtgqXBf0GlidTyazWNW2ftWt70="],
  ["wasm/vision_wasm_module_internal.js", 334166, "U5pDhv0S0HI9bpAOyARn0Wi6cpDdoveed6IYG46QYRU="],
  ["wasm/vision_wasm_module_internal.wasm", 13519940, "O1fktVrGNGv5QCEuPhElCzCKakdAdzheL1J7EZz3RSU="],
  ["wasm/vision_wasm_nosimd_internal.js", 333931, "lCZU29zrzgjqA5ryPRjli+vyPIYH10Aj0t9wccintjg="],
  ["wasm/vision_wasm_nosimd_internal.wasm", 12627509, "ybG2m7h7r55SklTYVZ3Lz0xanA7ahPVqEvF9Z1M17Jw="],
];
export const RUNTIME_ASSETS = [
  ...files.map(([url, bytes, hash]) => ({
    url: `${TASKS_ROOT}/${url}`,
    bytes,
    sha256: Array.from(atob(hash), (c) => c.charCodeAt(0).toString(16).padStart(2, "0")).join(""),
  })),
  EMBEDDER,
  { url: LITE0_URL, bytes: 7254339, sha256: LITE0_SHA256 },
];
