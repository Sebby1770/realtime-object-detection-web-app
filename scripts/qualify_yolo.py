"""Run the optional real-model qualification from a fresh process using the bundled images."""

import hashlib
import json
import platform
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def main():
    sys.path.insert(0, str(ROOT))
    from app import detector

    if detector.env_flag("YOLO_MOCK"):
        raise SystemExit("Disable YOLO_MOCK before qualifying the real model.")
    detector.warmup()
    status = detector.model_status()
    status["name"] = Path(status["name"]).name
    if not status["ready"]:
        raise SystemExit(f"YOLO could not complete the qualification. {status['error']}")
    machine = platform.machine()
    if sys.platform == "darwin":
        machine = subprocess.check_output(["sysctl", "-n", "machdep.cpu.brand_string"], text=True).strip()
    summary = {
        "hardware": machine,
        "os": platform.platform(),
        "python": platform.python_version(),
        "startup": status,
        "imageSize": detector.MODEL_IMAGE_SIZE,
        "confidence": detector.MODEL_CONFIDENCE,
        "images": [],
    }
    for name in ("desk", "kitchen", "street"):
        image = (ROOT / "static" / "samples" / f"{name}.jpg").read_bytes()
        result = detector.run_detection(detector.decode_jpeg(image))
        summary.update({key: result[key] for key in ("version", "modelHash", "delegate")})
        summary["images"].append({
            "sample": name,
            "sha256": hashlib.sha256(image).hexdigest(),
            "inference_ms": result["inference_ms"],
            "counts": result["class_counts"],
        })
    print(json.dumps(summary, indent=2))


if __name__ == "__main__":
    main()
