"""Serve the browser workspace with the Python standard library."""

import socket
from http import HTTPStatus
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parent.parent
STATIC = ROOT / "static"


class PublicFiles(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(ROOT), **kwargs)

    def send_head(self):
        if urlsplit(self.path).path == "/health":
            # No inference backend is attached in browser-only mode.
            self.send_response(HTTPStatus.NO_CONTENT)
            self.end_headers()
            return None

        path = Path(self.translate_path(self.path)).resolve()
        if path in {ROOT, ROOT / "index.html", ROOT / "favicon.svg", ROOT / "sw.js"} or (
            path.is_relative_to(STATIC) and path.is_file()
        ):
            return super().send_head()
        self.send_error(HTTPStatus.NOT_FOUND)
        return None


def serve(host: str, port: int) -> None:
    family = socket.getaddrinfo(host, port, type=socket.SOCK_STREAM)[0][0]

    class PreviewServer(ThreadingHTTPServer):
        address_family = family
        # A cold browser requests all of the ES modules and images together.
        request_queue_size = 128

    with PreviewServer((host, port), PublicFiles) as server:
        display_host = f"[{host}]" if ":" in host else host
        print(f"Browser workspace at http://{display_host}:{server.server_port}", flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass
