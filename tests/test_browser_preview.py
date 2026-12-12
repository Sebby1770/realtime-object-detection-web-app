"""The lightweight preview must boot and serve a complete page without site packages."""

import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from urllib.request import urlopen


def test_browser_preview_cold_start() -> None:
    root = Path(__file__).resolve().parents[1]
    # Use a pipe for readiness so every run gets its own ephemeral port.
    with subprocess.Popen(
        [sys.executable, "-S", "-m", "app", "--browser", "--port", "0"],
        cwd=root,
        stdout=subprocess.PIPE,
        stderr=subprocess.DEVNULL,
        text=True,
    ) as preview:
        try:
            assert preview.stdout is not None
            address = preview.stdout.readline().strip().split()[-1]
            paths = ["/", "/sw.js", "/favicon.svg", "/static/styles.css", "/static/samples/desk.jpg"]
            paths.extend("/" + module.relative_to(root).as_posix() for module in (root / "static").rglob("*.js"))

            def fetch(path: str) -> int:
                with urlopen(address + path, timeout=5) as response:
                    assert response.read()
                    return response.status

            with ThreadPoolExecutor(max_workers=12) as clients:
                assert all(status == 200 for status in clients.map(fetch, paths))
            with urlopen(address + "/health", timeout=5) as response:
                assert response.status == 204
        finally:
            preview.terminate()
