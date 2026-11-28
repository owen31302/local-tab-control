"""Serve a local pairing for the Firefox tab controls extension."""

import hmac
import json
import os
import secrets
import time
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

HOST = "127.0.0.1"
PORT = 47653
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
        if self.path != "/test":
            self.send_error(404)
            return
        self.respond(200, Path(__file__).with_name("test-page.html").read_bytes(),
                     "text/html; charset=utf-8")

    def do_POST(self):
        global pending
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
        for request_id, (expiry, _) in list(receipts.items()):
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
            try:
                length = int(self.headers.get("Content-Length", "0"))
                if not 0 < length <= 48_000:
                    raise ValueError()
                body = self.rfile.read(length)
                json.loads(body)
            except ValueError:
                self.send_error(400)
                return
            expiry, result = receipts[suffix]
            if result is None:
                receipts[suffix] = (expiry, body)
            self.respond(204)
            return

        if route == "receipt" and suffix in receipts:
            _, result = receipts[suffix]
            if result is None:
                self.respond(202)
            else:
                self.respond(200, result)
                del receipts[suffix]
            return

        if route == "queue" and suffix in ACTIONS:
            pending = ({"action": suffix}, now + 45)
            self.respond(204)
            return

        if route == "queue" and suffix in {"read-page", "click", "fill"}:
            try:
                length = int(self.headers.get("Content-Length", "0"))
                if not 0 < length <= 8192:
                    raise ValueError()
                options = json.loads(self.rfile.read(length))
                if not isinstance(options, dict) or not isinstance(options.get("page"), str):
                    raise ValueError()
            except ValueError:
                self.send_error(400)
                return
            if pending is not None and now < pending[1]:
                self.send_error(409)
                return
            request_id = secrets.token_hex(16)
            pending = ({"action": suffix, "id": request_id, "options": options}, now + 45)
            receipts[request_id] = (now + 90, None)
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
