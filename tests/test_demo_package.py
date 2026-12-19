import hashlib
import json
import subprocess
import sys
from pathlib import Path
from urllib.request import urlopen
from zipfile import ZipFile

from scripts.package_demo import build


def test_portable_kit_only_serves_the_app_and_starts_without_dependencies(tmp_path: Path) -> None:
    destination = tmp_path / "demo.zip"
    build(destination)
    with ZipFile(destination) as archive:
        assert archive.testzip() is None
        assert not any(name.endswith((".pt", ".env", ".pyc")) or "/.git/" in name for name in archive.namelist())
        archive.extractall(tmp_path)

    folder = tmp_path / "Realtime Detection"
    review = json.loads((folder / "Example review.json").read_text())
    source = folder / "static/samples/bench.mp4"
    assert hashlib.sha256(source.read_bytes()).hexdigest() == review["run"]["source"]["fingerprint"]
    assert (folder / "Motion Lab.mp4").stat().st_size > 0
    assert "Junction" in (folder / "Junction report.html").read_text(encoding="utf-8")
    assert (folder / "Walkthrough.mp4").stat().st_size > 0
    assert (folder / "Example report.html").is_file()

    # Launch the actual script without opening a real tab on the build agent.
    code = """import runpy, webbrowser
webbrowser.open_new_tab = lambda url: False
runpy.run_path("Open demo.py", run_name="__main__")
"""
    with subprocess.Popen(
        [sys.executable, "-S", "-c", code], cwd=folder, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True
    ) as server:
        try:
            assert server.stdout is not None
            address = server.stdout.readline().strip().split()[-1]
            assert address.startswith("http://127.0.0.1:") and address.endswith("/?demo=bench")
            with urlopen(address, timeout=5) as response:
                assert b"openBench" in response.read()
        finally:
            server.terminate()
