from __future__ import annotations

import argparse
import functools
import mimetypes
import threading
import webbrowser
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path


class ViewerHandler(SimpleHTTPRequestHandler):
    extensions_map = {
        **SimpleHTTPRequestHandler.extensions_map,
        ".glb": "model/gltf-binary",
        ".gltf": "model/gltf+json",
        ".js": "text/javascript",
        ".json": "application/json",
    }

    def log_message(self, format: str, *args: object) -> None:
        return

    def end_headers(self) -> None:
        self.send_header("Cache-Control", "no-store, no-cache, must-revalidate")
        self.send_header("Pragma", "no-cache")
        super().end_headers()


def main() -> None:
    parser = argparse.ArgumentParser(description="Open the generated BIM data viewer.")
    parser.add_argument(
        "--root",
        help="Pipeline output root. Defaults to the parent of this script's directory.",
    )
    parser.add_argument("--port", type=int, default=0, help="Local HTTP port; 0 selects a free port.")
    parser.add_argument("--no-browser", action="store_true")
    args = parser.parse_args()

    script_dir = Path(__file__).resolve().parent
    root = Path(args.root).expanduser().resolve() if args.root else script_dir.parent
    if not (root / "visualization" / "index.html").exists():
        raise FileNotFoundError(f"Visualization not found under {root}")

    mimetypes.add_type("model/gltf-binary", ".glb")
    handler = functools.partial(ViewerHandler, directory=str(root))
    server = ThreadingHTTPServer(("127.0.0.1", args.port), handler)
    port = server.server_address[1]
    url = f"http://127.0.0.1:{port}/visualization/index.html"
    print(f"BIM data viewer: {url}")
    print("Close this window or press Ctrl+C to stop the local viewer.")
    if not args.no_browser:
        threading.Timer(0.35, lambda: webbrowser.open(url)).start()
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
