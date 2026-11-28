#!/usr/bin/python3
"""Pair with and send explicit commands to the local Firefox companion."""

import argparse
import json
import sys
import time
from pathlib import Path
from urllib.error import URLError
from urllib.request import ProxyHandler, Request, build_opener

ROOT = "http://127.0.0.1:47653"
CODE = Path.home() / ".local/state/codex-firefox-bridge/pairing-code"
OPENER = build_opener(ProxyHandler({}))
TAB_ACTIONS = ("next-tab", "previous-tab", "top", "bottom", "highlight", "clear")


def post(path, code, payload=None):
    request = Request(
        ROOT + path,
        data=json.dumps(payload).encode() if payload is not None else None,
        headers={"Authorization": f"Bearer {code}"},
        method="POST",
    )
    with OPENER.open(request, timeout=4) as response:
        return response.status, response.read()


def execute(action, code, payload):
    _, body = post("/queue/" + action, code, payload)
    deadline = time.monotonic() + 45
    receipt = "/receipt/" + json.loads(body)["id"]
    while time.monotonic() < deadline:
        status, body = post(receipt, code)
        if status == 200:
            result = json.loads(body)
            if isinstance(result, str):
                raise ValueError(result)
            print(json.dumps(result, ensure_ascii=False, indent=2))
            return
        time.sleep(0.5)
    raise ValueError("Firefox did not respond. Check pairing and keep the target page active.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    commands.add_parser("pair", help="show the local pairing code")
    status = commands.add_parser("status", help="verify the local service")
    status.add_argument("--wait", type=float, default=0)
    read = commands.add_parser("read", help="read the active page that matches this URL")
    read.add_argument("page", help="page URL, without the query string or fragment")
    for action in ("click", "fill"):
        command = commands.add_parser(action, help="use a control index from a fresh read result")
        command.add_argument("snapshot", type=Path)
        command.add_argument("index", type=int)
    for action in TAB_ACTIONS:
        commands.add_parser(action, help="queue an action for Firefox's active tab or window")
    args = parser.parse_args()
    if args.command == "status":
        deadline = time.monotonic() + args.wait
        while True:
            try:
                post("/check", CODE.read_text(encoding="ascii").strip())
                print("Firefox local service is ready.")
                return
            except (FileNotFoundError, URLError):
                if time.monotonic() >= deadline:
                    raise
                time.sleep(0.25)

    code = CODE.read_text(encoding="ascii").strip()
    if args.command == "pair":
        print(code)
    elif args.command == "read":
        execute("read-page", code, {"page": args.page})
    elif args.command in TAB_ACTIONS:
        post("/queue/" + args.command, code)
        print("Action queued for Firefox.")
    else:
        snapshot = json.loads(args.snapshot.read_text(encoding="utf-8"))
        control = next((item for item in snapshot["controls"] if item["index"] == args.index), None)
        if control is None:
            raise ValueError("That control index is missing from the snapshot.")
        payload = {**control, "page": snapshot["page"], "revision": snapshot["revision"]}
        if args.command == "fill":
            payload["value"] = sys.stdin.read(1025)
            if len(payload["value"]) > 1024:
                raise ValueError("Fill accepts a maximum of 1024 characters from stdin.")
        execute(args.command, code, payload)


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, KeyError) as error:
        print(f"Firefox Tab Controls: {error}", file=sys.stderr)
        raise SystemExit(1)
