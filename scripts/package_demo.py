"""Build a portable, browser-only meeting kit from the published demo files."""

import argparse
import hashlib
import json
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile

ROOT = Path(__file__).resolve().parents[1]
LAUNCHER = '''"""Start the prepared example on an available loopback port."""
from app.browser_preview import serve

if __name__ == "__main__":
    serve("127.0.0.1", 0, demo=True)
'''
GUIDE = """Realtime Detection | Prepared example

Extract this entire folder before running anything.

For a 43-second introduction, play Walkthrough.mp4. Open the HTML report
in a browser to see the example decisions. These files work without Python.

For the traffic simulation, watch Motion Lab.mp4 and open Junction report.html.
In the interactive app press G and select Junction. Drag both ends of the line
inside the kerbs to exclude pedestrians and count 32 vehicles.

To change the rule, use Python 3.11 or newer. From the extracted folder run

    python3 "Open demo.py"

On Windows, use py -3 "Open demo.py". Keep that terminal open. The launcher
opens the prepared example in your default browser. If it does not open,
copy the printed loopback address. Press Ctrl+C in the terminal to stop.

Try 8 seconds, then 5. Click the striped gap at 22 seconds and inspect
the uncertain visit. The source is static/samples/bench.mp4. To replay
the sample decisions import Example review.json and select that file.

The example uses a synthetic pan and stored model observations. It needs
no network connection. Scanning new media requires the browser model
download. Run the full app at a stable address for offline installation
or persistent reviews. This portable launcher picks a new port each time.
"""


def build(destination: Path) -> None:
    manifest_path = "static/offline-manifest.json"
    manifest = json.loads((ROOT / manifest_path).read_bytes())
    files = {
        "LICENSE": "LICENSE",
        "static/fonts/OFL.txt": "static/fonts/OFL.txt",
        "app/__init__.py": "app/__init__.py",
        "app/browser_preview.py": "app/browser_preview.py",
        "sw.js": "sw.js",
        manifest_path: manifest_path,
        "docs/motion-lab.mp4": "Motion Lab.mp4",
        "docs/junction-report.html": "Junction report.html",
        "docs/bench-review.mp4": "Walkthrough.mp4",
        "docs/example-review.html": "Example report.html",
        "docs/example-review.json": "Example review.json",
        "docs/bench-scorecard.json": "Scorecard.json",
    }
    for asset in manifest["assets"]:
        path = "index.html" if asset["url"] == "./" else asset["url"]
        if path not in ("index.html", "favicon.svg") and not path.startswith("static/"):
            raise ValueError("Unexpected shell entry")
        source = ROOT / path
        if ".." in source.parts or not source.resolve().is_relative_to(ROOT):
            raise ValueError("Invalid package path")
        if hashlib.sha256(source.read_bytes()).hexdigest() != asset["sha256"]:
            raise ValueError(f"Stale asset {path}. Run node scripts/offline-manifest.mjs")
        files[path] = path
    prefix = "Realtime Detection/"
    with ZipFile(destination, "x", compression=ZIP_DEFLATED) as archive:
        archive.writestr(prefix + "Start here.txt", GUIDE)
        archive.writestr(prefix + "Open demo.py", LAUNCHER)
        for source, name in files.items():
            archive.write(ROOT / source, prefix + name)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("destination", type=Path, help="New ZIP file")
    build(parser.parse_args().destination)
