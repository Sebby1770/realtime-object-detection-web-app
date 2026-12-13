from __future__ import annotations

import asyncio
import hashlib
import math
import os
import threading
import time
from functools import lru_cache
from pathlib import Path
from typing import Any

MODEL_NAME = os.getenv("YOLO_MODEL", "yolov8n.pt")
MODEL_CONFIDENCE = float(os.getenv("YOLO_CONFIDENCE", "0.35"))
MODEL_IMAGE_SIZE = int(os.getenv("YOLO_IMAGE_SIZE", "640"))
MIN_CONFIDENCE = 0.05
MAX_CONFIDENCE = 0.95

TRUTHY = {"1", "true", "yes", "on"}

COCO_CLASSES: tuple[str, ...] = (
    "person", "bicycle", "car", "motorcycle", "airplane", "bus", "train", "truck", "boat",
    "traffic light", "fire hydrant", "stop sign", "parking meter", "bench", "bird", "cat", "dog",
    "horse", "sheep", "cow", "elephant", "bear", "zebra", "giraffe", "backpack", "umbrella",
    "handbag", "tie", "suitcase", "frisbee", "skis", "snowboard", "sports ball", "kite",
    "baseball bat", "baseball glove", "skateboard", "surfboard", "tennis racket", "bottle",
    "wine glass", "cup", "fork", "knife", "spoon", "bowl", "banana", "apple", "sandwich", "orange",
    "broccoli", "carrot", "hot dog", "pizza", "donut", "cake", "chair", "couch", "potted plant",
    "bed", "dining table", "toilet", "tv", "laptop", "mouse", "remote", "keyboard", "cell phone",
    "microwave", "oven", "toaster", "sink", "refrigerator", "book", "clock", "vase", "scissors",
    "teddy bear", "hair drier", "toothbrush",
)  # fmt: skip

UNAVAILABLE_MESSAGE = (
    "Ultralytics is not installed. Run pip install -r requirements.txt, "
    "or start with YOLO_MOCK=1 for a simulated detector."
)


def env_flag(name: str, default: bool = False) -> bool:
    value = os.getenv(name)
    if value is None:
        return default
    return value.strip().lower() in TRUTHY


class ModelUnavailable(RuntimeError):
    """The detection model cannot be loaded in this environment."""


PREDICTION_TIMEOUT = float(os.getenv("YOLO_TIMEOUT_SECONDS", "30"))
_STATUS_LOCK = threading.Lock()
_JOB_LOCK = threading.Lock()
_STATUS: dict[str, Any] = {
    "state": "idle",
    "loaded": False,
    "mock": False,
    "error": None,
    "warmup_ms": None,
    "prediction_ms": None,
}


def model_status() -> dict[str, Any]:
    with _STATUS_LOCK:
        mock = _STATUS["mock"] or env_flag("YOLO_MOCK")
        return {
            **_STATUS,
            "name": MODEL_NAME,
            "mock": mock,
            "ready": _STATUS["state"] == "ready" and not mock,
        }


def clamp_confidence(confidence: float | None) -> float:
    value = MODEL_CONFIDENCE if confidence is None else float(confidence)
    return max(MIN_CONFIDENCE, min(MAX_CONFIDENCE, value))


def decode_jpeg(frame_bytes: bytes) -> Any:
    """Decode a browser-sent JPEG frame into an OpenCV BGR image."""
    if not frame_bytes:
        raise ValueError("Empty frame received")

    import cv2
    import numpy as np

    frame_array = np.frombuffer(frame_bytes, dtype=np.uint8)
    frame = cv2.imdecode(frame_array, cv2.IMREAD_COLOR)

    if frame is None:
        raise ValueError("Could not decode frame")

    return frame


class _MockTensor:
    def __init__(self, values: Any) -> None:
        self._values = values

    def cpu(self) -> _MockTensor:
        return self

    def numpy(self) -> Any:
        return self._values


class _MockBoxes:
    def __init__(self, xyxy: Any, conf: Any, cls: Any) -> None:
        self.xyxy = _MockTensor(xyxy)
        self.conf = _MockTensor(conf)
        self.cls = _MockTensor(cls)


class _MockResult:
    def __init__(self, boxes: _MockBoxes, names: dict[int, str]) -> None:
        self.boxes = boxes
        self.names = names


class MockModel:
    """Deterministic stand-in for YOLO: a swaying person, a laptop and a cup."""

    names: dict[int, str] = dict(enumerate(COCO_CLASSES))

    def __init__(self) -> None:
        self._t = 0
        self._lock = threading.Lock()

    def predict(self, frame: Any, conf: float = 0.25, imgsz: int = 640, verbose: bool = False) -> list[_MockResult]:
        import numpy as np

        with self._lock:
            self._t += 1
            t = self._t
        height, width = frame.shape[:2]
        sway = math.sin(t / 9) * 0.12 * width
        candidates = [
            # (x1, y1, x2, y2), confidence, class id
            ((0.30 * width + sway, 0.12 * height, 0.56 * width + sway, 0.96 * height), 0.91, 0),
            ((0.58 * width, 0.55 * height, 0.90 * width, 0.88 * height), 0.84, 63),
            ((0.08 * width, 0.66 * height, 0.20 * width, 0.86 * height), 0.72, 41),
        ]
        kept = [item for item in candidates if item[1] >= conf]
        xyxy = np.array([item[0] for item in kept], dtype=float).reshape(-1, 4)
        confidences = np.array([item[1] for item in kept], dtype=float)
        classes = np.array([item[2] for item in kept], dtype=float)
        return [_MockResult(_MockBoxes(xyxy, confidences, classes), self.names)]


@lru_cache(maxsize=1)
def load_model() -> Any:
    if env_flag("YOLO_MOCK"):
        return MockModel()
    try:
        from ultralytics import YOLO, __version__
    except ImportError as exc:
        raise ModelUnavailable(UNAVAILABLE_MESSAGE) from exc

    model = YOLO(MODEL_NAME)
    # Hash the actual loaded checkpoint once. Never expose local paths in reports.
    checkpoint = Path(getattr(model, "ckpt_path", None) or MODEL_NAME)
    model._rtd_version = f"{checkpoint.name} · ultralytics {__version__}"
    model._rtd_sha256 = None
    try:
        if checkpoint.is_file():
            with checkpoint.open("rb") as weights:
                model._rtd_sha256 = hashlib.file_digest(weights, "sha256").hexdigest()
    except OSError:
        pass  # remote or inaccessible weights cannot be independently fingerprinted
    return model


def _model_job(frame: Any = None, threshold: float = MODEL_CONFIDENCE, *, startup: bool = False) -> tuple:
    """Bound both loading and prediction, even for stuck native code.

    A timeout cannot kill a native call. Keep its slot occupied until it exits,
    discard its result, and never let a late completion mark the server ready or
    touch a session tracker. A daemon thread also allows prompt process shutdown.
    """
    started = time.perf_counter()
    if not _JOB_LOCK.acquire(timeout=PREDICTION_TIMEOUT):
        raise ModelUnavailable("The detector is busy. Try browser detection.")
    predicting = startup or frame is not None
    done = threading.Event()
    expired = threading.Event()
    output: dict[str, Any] = {}

    def work() -> None:
        try:
            source = frame
            if startup:
                sample = Path(__file__).resolve().parents[1] / "static" / "samples" / "desk.jpg"
                source = decode_jpeg(sample.read_bytes())
            model = load_model()
            output["model"] = model
            with _STATUS_LOCK:
                if expired.is_set():
                    return
                if _STATUS["state"] not in {"ready", "mock"} or startup:
                    state = "warming" if predicting else "loaded"
                    if not predicting and _STATUS["error"]:
                        state = _STATUS["state"]  # metadata cannot clear a failed prediction
                    _STATUS.update(state=state, mock=isinstance(model, MockModel), loaded=True)
            if predicting:
                before = time.perf_counter()
                results = model.predict(source, conf=threshold, imgsz=MODEL_IMAGE_SIZE, verbose=False)
                if not results or not hasattr(results[0], "boxes"):
                    raise ModelUnavailable("The detector returned an invalid result.")
                output.update(results=results, elapsed=round((time.perf_counter() - before) * 1000, 2))
        except Exception as exc:
            output["error"] = exc
        finally:
            with _STATUS_LOCK:
                done.set()
                if expired.is_set():
                    _JOB_LOCK.release()

    with _STATUS_LOCK:
        if startup or not _STATUS["loaded"]:
            _STATUS.update(state="loading", error=None, prediction_ms=None, loaded=False, mock=False)
        if startup:
            _STATUS["warmup_ms"] = None
    try:
        threading.Thread(target=work, name="yolo-predict", daemon=True).start()
    except RuntimeError as exc:
        _JOB_LOCK.release()
        raise ModelUnavailable("Unable to start YOLO prediction.") from exc
    done.wait(max(0, PREDICTION_TIMEOUT - (time.perf_counter() - started)))
    with _STATUS_LOCK:
        if not done.is_set():
            expired.set()
            message = f"YOLO exceeded {PREDICTION_TIMEOUT:g}s. Try browser detection."
            _STATUS.update(state="timeout", error=message, prediction_ms=None)
            raise ModelUnavailable(message)
        try:
            if exc := output.get("error"):
                message = str(exc) if isinstance(exc, ModelUnavailable) else "YOLO failed. Check the model and weights."
                _STATUS.update(state="failed", error=message, prediction_ms=None, loaded="model" in output)
                raise ModelUnavailable(message) from exc
            model = output["model"]
            if predicting:
                mock = isinstance(model, MockModel)
                _STATUS.update(
                    state="mock" if mock else "ready",
                    mock=mock,
                    error=None,
                    prediction_ms=output["elapsed"],
                )
                if startup:
                    _STATUS["warmup_ms"] = round((time.perf_counter() - started) * 1000, 2)
            return model, output.get("results"), output.get("elapsed")
        finally:
            _JOB_LOCK.release()


def warmup() -> None:
    """Qualify the configured model on a bundled photograph at its real input size."""
    try:
        _model_job(startup=True)
    except ModelUnavailable:
        pass  # the job reported its own failure or deadline
    except Exception:
        with _STATUS_LOCK:
            _STATUS.update(state="failed", error="Unable to run the startup sample.", prediction_ms=None)


def _class_name(names: Any, class_id: int) -> str:
    if isinstance(names, dict):
        return str(names.get(class_id, class_id))

    try:
        return str(names[class_id])
    except (IndexError, TypeError):
        return str(class_id)


def run_detection(
    frame: Any,
    *,
    confidence: float | None = None,
    class_filter: list[str] | None = None,
    tracker: Any | None = None,
) -> dict[str, Any]:
    import numpy as np

    threshold = clamp_confidence(confidence)
    model, results, inference_ms = _model_job(frame, threshold)

    height, width = frame.shape[:2]
    result = results[0]
    detections: list[dict[str, Any]] = []

    if result.boxes is not None:
        boxes = result.boxes.xyxy.cpu().numpy()
        confidences = result.boxes.conf.cpu().numpy()
        class_ids = result.boxes.cls.cpu().numpy().astype(int)
        names = getattr(result, "names", getattr(model, "names", {}))

        for box, box_confidence, class_id in zip(boxes, confidences, class_ids, strict=False):
            x1, y1, x2, y2 = box.astype(float)
            x1 = float(np.clip(x1, 0, width))
            y1 = float(np.clip(y1, 0, height))
            x2 = float(np.clip(x2, 0, width))
            y2 = float(np.clip(y2, 0, height))

            label = _class_name(names, int(class_id))
            if class_filter and label not in class_filter:
                continue
            detections.append(
                {
                    "label": label,
                    "confidence": round(float(box_confidence), 4),
                    "box": {
                        "x": round(x1, 2),
                        "y": round(y1, 2),
                        "width": round(max(0.0, x2 - x1), 2),
                        "height": round(max(0.0, y2 - y1), 2),
                    },
                }
            )

    if tracker is not None:
        detections = tracker.assign(detections)

    class_counts: dict[str, int] = {}
    for detection in detections:
        class_counts[detection["label"]] = class_counts.get(detection["label"], 0) + 1

    mock = isinstance(model, MockModel)
    device = getattr(getattr(model, "predictor", None), "device", None)
    return {
        "type": "detections",
        "version": "mock" if mock else getattr(model, "_rtd_version", Path(MODEL_NAME).name),
        "modelHash": getattr(model, "_rtd_sha256", None),
        "delegate": "mock" if mock else str(device or "unknown"),
        "frame_width": width,
        "frame_height": height,
        "confidence_threshold": round(threshold, 4),
        "inference_ms": inference_ms,
        "class_counts": class_counts,
        "detections": detections,
    }


def model_info() -> dict[str, Any]:
    model, _, _ = _model_job()
    names = getattr(model, "names", {})
    if isinstance(names, dict):
        classes = [str(value) for value in names.values()]
    else:
        classes = [str(name) for name in names]
    return {
        "model": MODEL_NAME,
        "confidence_default": MODEL_CONFIDENCE,
        "image_size": MODEL_IMAGE_SIZE,
        "classes": classes,
        "mock": isinstance(model, MockModel),
    }


async def detect_objects(
    frame_bytes: bytes,
    *,
    confidence: float | None = None,
    class_filter: list[str] | None = None,
    tracker: Any | None = None,
) -> dict[str, Any]:
    frame = decode_jpeg(frame_bytes)
    return await asyncio.to_thread(
        run_detection,
        frame,
        confidence=confidence,
        class_filter=class_filter,
        tracker=tracker,
    )
