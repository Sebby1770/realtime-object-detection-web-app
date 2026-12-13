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

    def end_headers(self):
        # Module URLs are stable across updates. Let the browser reuse validated
        # responses, but never mix an old import with a new application shell.
        path = urlsplit(self.path).path
        if path == "/" or path.endswith((".html", ".css", ".js", ".json")):
            self.send_header("Cache-Control", "no-cache")
        super().end_headers()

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


def serve(host: str, port: int, *, demo: bool = False) -> None:
    family = socket.getaddrinfo(host, port, type=socket.SOCK_STREAM)[0][0]

    class PreviewServer(ThreadingHTTPServer):
        address_family = family
        # A cold browser requests all of the ES modules and images together.
        request_queue_size = 128

    with PreviewServer((host, port), PublicFiles) as server:
        display_host = f"[{host}]" if ":" in host else host
        if host in {"0.0.0.0", "::"}:
            display_host = "[::1]" if host == "::" else "127.0.0.1"
        address = f"http://{display_host}:{server.server_port}"
        if demo:
            address += "/?demo=bench"
        print(f"Browser workspace at {address}", flush=True)
        if demo:
            import threading
            import webbrowser

            # A text-mode browser can block until it exits. Start serving immediately.
            threading.Thread(target=webbrowser.open_new_tab, args=(address,), daemon=True).start()
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass
