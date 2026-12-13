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
                    if path == "/" or path.endswith((".js", ".css")):
                        assert response.headers.get("Cache-Control") == "no-cache"
                    assert response.read()
                    return response.status

            with ThreadPoolExecutor(max_workers=12) as clients:
                assert all(status == 200 for status in clients.map(fetch, paths))
            with urlopen(address + "/health", timeout=5) as response:
                assert response.status == 204
        finally:
            preview.terminate()


def test_demo_opens_the_prepared_example_without_a_model_or_camera() -> None:
    import threading
    from unittest.mock import patch

    from app.__main__ import main

    opened = threading.Event()
    with (
        patch("webbrowser.open_new_tab", side_effect=lambda url: opened.set()) as launch,
        patch("app.browser_preview.ThreadingHTTPServer.serve_forever", side_effect=lambda: opened.wait(3)),
    ):
        main(["--demo", "--port", "0"])
    launch.assert_called_once()
    address = launch.call_args.args[0]
    assert address.startswith("http://127.0.0.1:")
    assert address.endswith("/?demo=bench")
    assert ":0/" not in address
