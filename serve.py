"""Serve the local viewer. Only files inside the packaged app are accessible."""
import argparse
import hashlib
import http.client
import json
from email import policy
from email.parser import BytesParser

from credentials import api_key
from gemini import PROMPTS, GenerationError, generate
import sys
import webbrowser
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parent
INSTANCE = hashlib.sha256(str(ROOT).encode()).hexdigest().encode()
MAX_IMAGE_BYTES = 32 * 1024 * 1024
IMAGE_MIMES = {"image/png", "image/jpeg", "image/webp"}


def read_view_images(body, content_type):
    message = BytesParser(policy=policy.default).parsebytes(
        b"Content-Type: " + content_type.encode("ascii") + b"\r\n\r\n" + body
    )
    images = {}
    for part in message.iter_parts():
        name = part.get_param("name", header="Content-Disposition")
        mime = part.get_content_type()
        if name not in {"warp", "original"} or name in images or mime not in IMAGE_MIMES:
            raise ValueError("Expected one warped PNG and one original photo.")
        image = part.get_payload(decode=True)
        if not image or len(image) > MAX_IMAGE_BYTES:
            raise ValueError("Each input image must be 32 MB or less.")
        images[name] = (mime, image)
    if set(images) != {"warp", "original"} or images["warp"][0] != "image/png":
        raise ValueError("Expected one warped PNG and one original photo.")
    return images["warp"], images["original"]


class Handler(SimpleHTTPRequestHandler):
    def do_GET(self):
        if self.path == "/.parallax-instance":
            self.send_response(200)
            self.send_header("Content-Type", "text/plain")
            self.send_header("Content-Length", str(len(INSTANCE)))
            self.end_headers()
            self.wfile.write(INSTANCE)
            return
        if ".git" in Path(self.translate_path(self.path)).parts:
            self.send_error(404)
            return
        super().do_GET()

    def api_response(self, status, payload, mime="application/json"):
        body = payload if isinstance(payload, bytes) else json.dumps(payload, ensure_ascii=False).encode()
        self.send_response(status)
        self.send_header("Content-Type", mime)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def do_POST(self):
        port = self.server.server_port
        host = self.headers.get("Host", "")
        if host not in {f"127.0.0.1:{port}", f"localhost:{port}"} or self.headers.get("Origin") != "http://" + host:
            self.api_response(403, {"error":"Start generation from the local preview page."})
            return
        kind = self.path.rsplit("/", 1)[-1]
        if self.path != "/api/generate/" + kind or kind not in PROMPTS:
            self.api_response(404, {"error":"Unknown map type."})
            return
        mime = self.headers.get_content_type()
        try:
            length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            length = 0
        if kind == "view":
            if mime != "multipart/form-data" or not 0 < length <= 2 * MAX_IMAGE_BYTES + 65536:
                self.api_response(400, {"error":"Send the warped PNG and original photo together, up to 32 MB each."})
                return
        elif mime not in IMAGE_MIMES or not 0 < length <= MAX_IMAGE_BYTES:
            self.api_response(400, {"error":"Choose a PNG, JPEG or WebP color image of 32 MB or less."})
            return
        request_key = self.headers.get("X-Gemini-Key", "").strip()
        if request_key and (not request_key.isascii() or not request_key.isprintable()
                            or any(char.isspace() for char in request_key)):
            self.api_response(400, {"error":"The Gemini API key entered for this request is invalid."})
            return
        try:
            key = request_key or api_key()
            if not key:
                self.api_response(503, {"error":"Enter a Gemini API key on this page or configure a local key using the included key setup command."})
                return
            image = self.rfile.read(length)
            original = None
            if kind == "view":
                try:
                    (mime, image), original = read_view_images(image, self.headers["Content-Type"])
                except ValueError as exc:
                    self.api_response(400, {"error": str(exc)})
                    return
            output = generate(kind, mime, image, key, original)
            self.api_response(200, output, "image/png")
        except (GenerationError, RuntimeError) as exc:
            self.api_response(502, {"error": str(exc)})

    def list_directory(self, path):
        self.send_error(403)
        return None

    def end_headers(self):
        self.send_header("X-Content-Type-Options", "nosniff")
        super().end_headers()

    def log_message(self, fmt, *args):
        if args and str(args[0]).startswith("code "):
            super().log_message(fmt, *args)


def same_instance(port):
    conn = http.client.HTTPConnection("127.0.0.1", port, timeout=0.4)
    try:
        conn.request("GET", "/.parallax-instance")
        res = conn.getresponse()
        return res.status == 200 and res.read(100) == INSTANCE
    except (OSError, http.client.HTTPException):
        return False
    finally:
        conn.close()


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--no-open", action="store_true")
    args = parser.parse_args()
    for port in range(8923, 8943):
        url = f"http://127.0.0.1:{port}/"
        try:
            server = ThreadingHTTPServer(("127.0.0.1", port), partial(Handler, directory=str(ROOT)))
        except PermissionError:
            raise
        except OSError:
            if same_instance(port):
                print(url, flush=True)
                if not args.no_open:
                    webbrowser.open(url)
                return
            continue
        print(f"GraphicsBanana is running at {url}\nPress Ctrl+C to stop the local server.", flush=True)
        if not args.no_open:
            webbrowser.open(url)
        with server:
            try:
                server.serve_forever()
            except KeyboardInterrupt:
                pass
        return
    sys.exit("Ports 8923 through 8942 are all in use.")


if __name__ == "__main__":
    main()
