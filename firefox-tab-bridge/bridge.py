"""Serve a local pairing for the Firefox tab controls extension."""

import hmac
import json
import os
import secrets
import time
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
from subprocess import SubprocessError

HOST = "127.0.0.1"
PORT = 47653
TEST_PAGE = f"http://{HOST}:{PORT}/test"
ACTIONS = {"top", "bottom", "highlight", "clear", "next-tab", "previous-tab"}


def load_code():
    directory = Path.home() / ".local" / "state" / "codex-firefox-bridge"
    directory.mkdir(mode=0o700, parents=True, exist_ok=True)
    path = directory / "pairing-code"
    try:
        with path.open(encoding="ascii") as existing:
            return existing.read().strip()
    except FileNotFoundError:
        code = secrets.token_hex(16)
        fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        with os.fdopen(fd, "w", encoding="ascii") as created:
            created.write(code)
        return code


CODE = None
pending = None
receipts = {}
native_arm_file = Path.home() / ".local/state/codex-firefox-bridge/native-test-until"
started_at = time.monotonic()
native_request = None


def native_grant(now, page):
    if os.environ.get("XDG_SESSION_TYPE") != "x11":
        return None
    try:
        grant = json.loads(native_arm_file.read_text(encoding="ascii"))
        expiry = grant["expires"]
        if grant["page"] == page and now < expiry <= now + 300 and expiry > started_at + 300:
            return expiry
    except (OSError, KeyError, TypeError, ValueError):
        pass
    return None


class BridgeHandler(BaseHTTPRequestHandler):
    def setup(self):
        super().setup()
        self.connection.settimeout(3)

    def respond(self, status, body=b"", content_type="application/json"):
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        if body:
            self.wfile.write(body)

    def do_GET(self):
        if self.path == "/test/element-actions":
            self.respond(200, Path(__file__).with_name("test-element-actions.html").read_bytes(),
                         "text/html; charset=utf-8")
            return
        if self.path == "/test/screenshots":
            body = b"""<!doctype html>
<title>Local Tab Control Screenshot Test</title>
<meta charset="utf-8">
<style>
body { margin: 0; background: #f3f4f6; }
main { position: relative; height: 2400px; }
header, footer { position: absolute; width: 100%; height: 80px; }
header { top: 0; background: #336699; }
footer { bottom: 0; background: #993366; }
#capture-target { position: absolute; top: 960px; left: 120px;
                  width: 240px; height: 120px; background: #228844; }
</style>
<main>
  <header>Top of screenshot test page</header>
  <section aria-label="Screenshot target" id="capture-target">Element screenshot target</section>
  <footer>Bottom of screenshot test page</footer>
</main>"""
            self.respond(200, body, "text/html; charset=utf-8")
            return
        if self.path in ("/test/navigation", "/test/popup", "/test/frame"):
            names = {"/test/navigation": "Navigation test arrived",
                     "/test/popup": "Popup test arrived", "/test/frame": "Frame test"}
            title = names[self.path]
            body = f"<!doctype html><title>{title}</title><h1>{title}</h1>".encode()
            self.respond(200, body, "text/html; charset=utf-8")
            return
        if self.path in ("/test/download", "/test/button-download"):
            if self.path == "/test/button-download":
                body = b"Local Tab Control button download test\n"
                filename = "local-tab-control-button-download-test.txt"
            else:
                body = b"Local Tab Control download test\n"
                filename = "local-tab-control-download-test.txt"
            self.send_response(200)
            self.send_header("Content-Type", "text/plain; charset=utf-8")
            self.send_header("Content-Disposition", f'attachment; filename="{filename}"')
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(body)
            return
        if self.path != "/test":
            self.send_error(404)
            return
        self.respond(200, Path(__file__).with_name("test-page.html").read_bytes(),
                     "text/html; charset=utf-8")

    def do_POST(self):
        global pending, native_request
        if self.path == "/test/upload":
            expected = b"Local Tab Control upload test\n"
            if (self.headers.get("Origin") != f"http://{HOST}:{PORT}" or
                    self.headers.get("Content-Length") != str(len(expected)) or
                    self.rfile.read(len(expected)) != expected):
                self.send_error(400, "Invalid local test upload")
                return
            self.respond(204)
            return

        authorization = self.headers.get("Authorization", "")
        if not hmac.compare_digest(authorization.encode(), f"Bearer {CODE}".encode()):
            self.send_error(403)
            return

        if self.path == "/check":
            self.send_response(204)
            self.end_headers()
            return

        if self.path == "/result":
            length = int(self.headers.get("Content-Length", "0"))
            if not 0 < length <= 256:
                self.send_error(400)
                return
            result = self.rfile.read(length).decode("utf-8", errors="replace")
            print(f"Firefox: {result!r}", flush=True)
            self.send_response(204)
            self.end_headers()
            return

        now = time.monotonic()
        for request_id, (expiry, _, _) in list(receipts.items()):
            if now >= expiry:
                del receipts[request_id]

        if self.path == "/poll":
            command = {"action": None}
            if pending is not None:
                queued, expiry = pending
                pending = None
                if now < expiry:
                    command = queued
            self.respond(200, json.dumps(command).encode())
            return

        route, _, suffix = self.path[1:].partition("/")
        if route == "result" and suffix in receipts:
            expiry, result, action_type = receipts[suffix]
            try:
                length = int(self.headers.get("Content-Length", "0"))
                limit = {"screenshot": 8_000_100, "list-tabs": 1_000_000}.get(action_type, 48_000)
                if not 0 < length <= limit:
                    raise ValueError()
                body = self.rfile.read(length)
                decoded = json.loads(body)
            except ValueError:
                self.send_error(400)
                return
            if result is None:
                if native_request is not None and suffix == native_request[0]:
                    _, action, page, grant = native_request
                    native_request = None
                    if isinstance(decoded, dict):
                        try:
                            from native_click import right_click

                            point = decoded.get("nativePoint")
                            title = decoded.get("title")
                            if (not isinstance(point, list) or len(point) != 2 or
                                    any(type(value) is not int or not -32768 <= value <= 32767
                                        for value in point) or
                                    not isinstance(title, str) or not 0 < len(title) <= 512):
                                raise ValueError("Firefox did not provide a valid target position and title.")

                            def consume_grant():
                                if native_grant(time.monotonic(), page) != grant:
                                    raise ValueError("The native right-click permission expired or changed.")
                                native_arm_file.unlink()

                            right_click(*point, title=title, consume=consume_grant)
                            body = json.dumps({"performed": action}).encode()
                        except (ImportError, OSError, ValueError, SubprocessError) as error:
                            body = json.dumps(str(error)).encode()
                    elif not isinstance(decoded, str):
                        body = json.dumps("Firefox did not return a right-click result.").encode()
                receipts[suffix] = (expiry, body, action_type)
            self.respond(204)
            return

        if route == "receipt" and suffix in receipts:
            _, result, _ = receipts[suffix]
            if result is None:
                self.respond(202)
            else:
                self.respond(200, result)
                del receipts[suffix]
            return

        if route == "queue" and suffix in ACTIONS:
            if pending is not None and now < pending[1]:
                self.send_error(409, "Another Firefox command is waiting in the queue")
                return
            pending = ({"action": suffix}, now + 45)
            self.respond(204)
            return

        if route == "queue" and suffix in {"read-page", "video-stats", "click", "fill",
                                          "reload", "context-menu", "right-click-test", "right-click",
                                          "open-url", "click-wait", "upload", "locate", "click-locator",
                                          "screenshot", "download", "wait-popup", "list-tabs", "switch-tab",
                                          "press-key", "browser-shortcut", "click-download", "wait-for",
                                          "wait-all", "form-control", "close-tab", "scroll-to",
                                          "focus-element", "double-click", "type-text"}:
            try:
                length = int(self.headers.get("Content-Length", "0"))
                limit = 1_410_000 if suffix == "upload" else 8192
                if not 0 < length <= limit:
                    raise ValueError()
                options = json.loads(self.rfile.read(length))
                if not isinstance(options, dict) or (suffix not in {"list-tabs", "switch-tab"} and
                                                     not isinstance(options.get("page"), str)):
                    raise ValueError()
            except ValueError:
                self.send_error(400)
                return
            if pending is not None and now < pending[1]:
                self.send_error(409)
                return
            native = suffix in {"right-click", "right-click-test"}
            if native:
                grant = native_grant(now, options["page"])
                if (grant is None or (suffix == "right-click-test" and options["page"] != TEST_PAGE) or
                        (native_request is not None and native_request[0] in receipts)):
                    self.send_error(409, "Enable one right-click for the requested page from your terminal first")
                    return
            request_id = secrets.token_hex(16)
            pending = ({"action": suffix, "id": request_id, "options": options}, now + 45)
            receipts[request_id] = (now + 90, None, suffix)
            if native:
                native_request = (request_id, suffix, options["page"], grant)
            self.respond(202, json.dumps({"id": request_id}).encode())
            return

        self.send_error(404)

    def log_message(self, format, *args):
        pass


if __name__ == "__main__":
    CODE = load_code()
    with HTTPServer((HOST, PORT), BridgeHandler) as server:
        print(f"Firefox bridge listening on {HOST}:{PORT}", flush=True)
        server.serve_forever()
