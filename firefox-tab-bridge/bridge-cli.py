#!/usr/bin/python3
"""Pair with and send explicit commands to the local Firefox companion."""

import argparse
import base64
import json
import mimetypes
import stat
import sys
import time
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.parse import urlsplit
from urllib.request import ProxyHandler, Request, build_opener

ROOT = "http://127.0.0.1:47653"
CODE = Path.home() / ".local/state/codex-firefox-bridge/pairing-code"
OPENER = build_opener(ProxyHandler({}))
TAB_ACTIONS = ("next-tab", "previous-tab", "top", "bottom", "highlight", "clear")
LOCATOR_KINDS = ("css", "text", "role", "label", "testid")
LOCATOR_ACTIONS = ("locate", "click-locator", "click-download", "set-checked", "select-option",
                   "fill-editable", "scroll-to", "focus-element", "double-click", "type-text")


def post(path, code, payload=None):
    request = Request(
        ROOT + path,
        data=json.dumps(payload).encode() if payload is not None else None,
        headers={"Authorization": f"Bearer {code}"},
        method="POST",
    )
    with OPENER.open(request, timeout=4) as response:
        return response.status, response.read()


def execute(action, code, payload, output=None):
    _, body = post("/queue/" + action, code, payload)
    deadline = time.monotonic() + 45
    receipt = "/receipt/" + json.loads(body)["id"]
    while time.monotonic() < deadline:
        status, body = post(receipt, code)
        if status == 200:
            result = json.loads(body)
            if isinstance(result, str):
                raise ValueError(result)
            if action == "wait-for" and not result["matched"]:
                elapsed = result["waitedMs"] / 1000
                raise ValueError(f'Wait for {result["condition"]} timed out after {elapsed:.1f}s. '
                                 f'{result["lastObservation"]}')
            if action == "wait-all" and not result["matched"]:
                elapsed = result["waitedMs"] / 1000
                pending = "\n".join(
                    f'- {condition["label"]} ({condition["condition"]}): {condition["lastObservation"]}'
                    for condition in result["results"] if not condition["matched"]
                )
                raise ValueError(f"Wait for all conditions timed out after {elapsed:.1f}s. Still unmet:\n{pending}")
            if output is not None:
                png = base64.b64decode(result.pop("png"), validate=True)
                if not png.startswith(b"\x89PNG\r\n\x1a\n"):
                    raise ValueError("Firefox did not return a PNG screenshot.")
                with output.open("xb") as file:
                    file.write(png)
                result["path"] = str(output.resolve())
            print(json.dumps(result, ensure_ascii=False, indent=2))
            return
        time.sleep(0.5)
    raise ValueError("Firefox did not respond. Check pairing and keep the target page active.")


def arm_right_click(page):
    parsed = urlsplit(page)
    if (parsed.scheme not in ("http", "https") or not parsed.hostname or
            parsed.username is not None or parsed.query or parsed.fragment):
        raise ValueError("Use an HTTP(S) page URL without credentials, a query, or a fragment.")
    page = parsed._replace(path=parsed.path or "/").geturl()
    if not sys.stdin.isatty():
        raise ValueError("Enable this right-click in your own desktop terminal.")
    response = input(f"Allow one native right-click on {page}? [y/N] ")
    if response.strip().lower() != "y":
        return
    from tempfile import NamedTemporaryFile

    with NamedTemporaryFile(mode="w", encoding="ascii", dir=CODE.parent, delete=False) as arm:
        json.dump({"page": page, "expires": time.monotonic() + 300}, arm)
    Path(arm.name).replace(CODE.with_name("native-test-until"))
    print("One native right-click enabled for this page for five minutes.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    commands.add_parser("pair", help="show the local pairing code")
    status = commands.add_parser("status", help="verify the local service")
    status.add_argument("--wait", type=float, default=0)
    read = commands.add_parser("read", help="read the active page that matches this URL")
    read.add_argument("page", help="page URL, without the query string or fragment")
    video_stats = commands.add_parser("video-stats", help="read playback and dropped-frame counts")
    video_stats.add_argument("page", help="page URL, without the query string or fragment")
    reload_tab = commands.add_parser("reload", help="reload the active tab that matches this URL")
    reload_tab.add_argument("page", help="page URL, without the query string or fragment")
    open_url = commands.add_parser("open-url", help="open an HTTP(S) URL in a new tab")
    open_url.add_argument("page")
    wait_click = commands.add_parser("click-wait", help="wait for a unique control and click it")
    wait_click.add_argument("page", help="page URL, without the query string or fragment")
    wait_click.add_argument("label", help="exact visible control label")
    wait_for = commands.add_parser("wait-for", help="wait until a page condition is satisfied")
    wait_for.add_argument("page", help="active page URL without query string or fragment")
    wait_for.add_argument("condition", choices=("text", "visible", "hidden", "value", "checked", "selected"))
    wait_for.add_argument("--expected", help="text substring or exact form value to match")
    wait_for.add_argument("--kind", choices=LOCATOR_KINDS, default="css")
    wait_for.add_argument("--locator", help="CSS selector, exact text or role")
    wait_for.add_argument("--name", help="exact accessible name for a role match")
    wait_for.add_argument("--frame", help="CSS selector for one same-origin iframe")
    wait_for.add_argument("--scope", help="CSS selector for the section containing the target")
    wait_for.add_argument("--has-text", help="require the matched element to contain this text")
    wait_for.add_argument("--timeout-ms", type=int, default=8000)
    wait_all = commands.add_parser("wait-all", help="wait for all conditions in a JSON array")
    wait_all.add_argument("page", help="active page URL without query string or fragment")
    wait_all.add_argument("conditions", type=Path, help="JSON array of labeled wait conditions")
    wait_all.add_argument("--timeout-ms", type=int, default=8000)
    commands.add_parser("list-tabs", help="list non-private web tabs and their IDs")
    switch = commands.add_parser("switch-tab", help="activate a Firefox tab by its ID")
    switch.add_argument("tab_id", type=int)
    close = commands.add_parser("close-tab", help="close one tab if its ID and exact URL match")
    close.add_argument("tab_id", type=int)
    close.add_argument("page", help="exact expected URL, including any query string or fragment")
    keys = commands.add_parser("press-key", help="send a shortcut to page event handlers")
    keys.add_argument("page")
    keys.add_argument("key")
    keys.add_argument("--modifier", action="append", default=[],
                      choices=("Control", "Alt", "Shift", "Meta"))
    browser_keys = commands.add_parser("browser-shortcut", help="run a supported Firefox browser shortcut")
    browser_keys.add_argument("page")
    browser_keys.add_argument("shortcut", choices=("Control+r", "Alt+ArrowLeft", "Alt+ArrowRight"))
    for action in LOCATOR_ACTIONS:
        help_text = {
            "scroll-to": "scroll a matching element into view",
            "focus-element": "focus a matching element in the active page",
            "double-click": "send a double-click sequence to a matching element",
            "type-text": "send up to 200 characters from standard input one at a time",
        }
        locator = commands.add_parser(action, help=help_text.get(action, "act on a matching element"))
        locator.add_argument("page", help="active page URL without query string or fragment")
        locator.add_argument("kind", choices=LOCATOR_KINDS)
        locator.add_argument("value")
        locator.add_argument("--name", help="exact accessible name for a role match")
        locator.add_argument("--frame", help="CSS selector for one same-origin iframe")
        locator.add_argument("--scope", help="CSS selector for the section containing the target")
        locator.add_argument("--has-text", help="require the matched element to contain this text")
        if action == "click-locator":
            locator.add_argument("--wait", choices=("navigation", "popup"))
            locator.add_argument("--destination", help="exact URL expected after clicking")
        if action == "click-download":
            locator.add_argument("--url", required=True, help="exact expected download URL")
        if action == "set-checked":
            locator.add_argument("--checked", required=True, choices=("true", "false"))
        if action == "select-option":
            locator.add_argument("--option", required=True, help="exact option value")
    screenshot = commands.add_parser("screenshot", help="save the active page's viewport as a PNG")
    screenshot.add_argument("page")
    screenshot.add_argument("output", type=Path)
    screenshot_full = commands.add_parser("screenshot-full", help="save the whole active page as a PNG")
    screenshot_full.add_argument("page")
    screenshot_full.add_argument("output", type=Path)
    screenshot_element = commands.add_parser("screenshot-element", help="save a matching element as a PNG")
    screenshot_element.add_argument("page")
    screenshot_element.add_argument("output", type=Path)
    screenshot_element.add_argument("kind", choices=LOCATOR_KINDS)
    screenshot_element.add_argument("value")
    screenshot_element.add_argument("--name", help="exact accessible name for a role match")
    screenshot_element.add_argument("--scope", help="CSS selector for the section containing the target")
    screenshot_element.add_argument("--has-text", help="require the matched element to contain this text")
    download = commands.add_parser("download", help="download a URL in Firefox and wait for completion")
    download.add_argument("page", help="active page URL without query string or fragment")
    download.add_argument("url", help="HTTP(S) URL to download")
    wait_popup = commands.add_parser("wait-popup", help="observe a popup opened after this command starts")
    wait_popup.add_argument("page", help="active opener URL without query string or fragment")
    wait_popup.add_argument("destination", help="exact URL expected for the popup")
    commands.add_parser("arm-right-click-test", help="enable one desktop right-click on the local fixture")
    commands.add_parser("right-click-test", help="request the armed test click")
    arm = commands.add_parser("arm-right-click", help="allow one native right-click for one page")
    arm.add_argument("page", help="page URL, without the query string or fragment")
    for action in ("click", "fill", "right-click", "context-menu", "upload"):
        command = commands.add_parser(action, help="use a control index from a fresh read result")
        command.add_argument("snapshot", type=Path)
        command.add_argument("index", type=int)
        if action == "upload":
            command.add_argument("file", type=Path, help="explicit local file, at most 1 MiB")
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
    elif args.command == "arm-right-click-test":
        arm_right_click(ROOT + "/test")
    elif args.command == "arm-right-click":
        arm_right_click(args.page)
    elif args.command == "right-click-test":
        execute("right-click-test", code, {"page": ROOT + "/test"})
    elif args.command == "read":
        execute("read-page", code, {"page": args.page})
    elif args.command in ("video-stats", "reload", "open-url"):
        execute(args.command, code, {"page": args.page})
    elif args.command == "click-wait":
        execute("click-wait", code, {"page": args.page, "label": args.label})
    elif args.command == "wait-for":
        expected = args.expected
        if args.condition == "checked":
            if expected not in ("true", "false"):
                parser.error("checked requires --expected true or false")
            expected = expected == "true"
        options = {"page": args.page, "condition": args.condition,
                   "expected": expected, "timeoutMs": args.timeout_ms}
        if args.locator:
            options["locator"] = {"kind": args.kind, "value": args.locator,
                                  "name": args.name, "frame": args.frame, "scope": args.scope,
                                  "hasText": args.has_text}
        execute("wait-for", code, options)
    elif args.command == "wait-all":
        conditions = json.loads(args.conditions.read_text(encoding="utf-8"))
        execute("wait-all", code, {"page": args.page, "conditions": conditions, "timeoutMs": args.timeout_ms})
    elif args.command == "list-tabs":
        execute("list-tabs", code, {})
    elif args.command == "switch-tab":
        execute("switch-tab", code, {"tabId": args.tab_id})
    elif args.command == "close-tab":
        execute("close-tab", code, {"tabId": args.tab_id, "page": args.page})
    elif args.command == "press-key":
        execute("press-key", code, {"page": args.page, "key": args.key, "modifiers": args.modifier})
    elif args.command == "browser-shortcut":
        execute("browser-shortcut", code, {"page": args.page, "shortcut": args.shortcut})
    elif args.command in LOCATOR_ACTIONS:
        payload = {
            "page": args.page,
            "locator": {"kind": args.kind, "value": args.value, "name": args.name,
                        "frame": args.frame, "scope": args.scope, "hasText": args.has_text}
        }
        if args.command == "click-locator" and args.wait:
            if not args.destination:
                parser.error("--wait requires --destination")
            payload.update(wait=args.wait, destination=args.destination)
        if args.command == "click-download":
            payload["url"] = args.url
        if args.command == "set-checked":
            payload.update(operation="checked", expected=args.checked == "true")
        elif args.command == "select-option":
            payload.update(operation="select", expected=args.option)
        elif args.command == "fill-editable":
            expected = sys.stdin.read(4097)
            if len(expected) > 4096:
                raise ValueError("Editable text accepts a maximum of 4096 characters from stdin.")
            payload.update(operation="editable", expected=expected)
        elif args.command == "type-text":
            text = sys.stdin.read(201)
            if not 1 <= len(text) <= 200:
                raise ValueError("Provide 1 to 200 characters on standard input.")
            payload["text"] = text
        execute("form-control" if "operation" in payload else args.command, code, payload)
    elif args.command in ("screenshot", "screenshot-full", "screenshot-element"):
        if args.output.exists():
            raise ValueError("Choose a new screenshot path. Existing files are preserved.")
        payload = {"page": args.page}
        if args.command == "screenshot-full":
            payload["mode"] = "full"
        elif args.command == "screenshot-element":
            payload.update(mode="element", locator={"kind": args.kind, "value": args.value,
                                                    "name": args.name, "scope": args.scope,
                                                    "hasText": args.has_text})
        execute("screenshot", code, payload, output=args.output)
    elif args.command == "download":
        execute("download", code, {"page": args.page, "url": args.url})
    elif args.command == "wait-popup":
        execute("wait-popup", code, {"page": args.page, "destination": args.destination})
    elif args.command in TAB_ACTIONS:
        try:
            post("/queue/" + args.command, code)
        except HTTPError as error:
            if error.code == 409:
                raise ValueError("Another Firefox command is waiting in the queue. Try again shortly.") from None
            raise
        print("Action queued for Firefox.")
    else:
        snapshot = json.loads(args.snapshot.read_text(encoding="utf-8"))
        targets = "rightClickTargets" if args.command in ("right-click", "context-menu") else "controls"
        control = next((item for item in snapshot[targets] if item["index"] == args.index), None)
        if control is None:
            raise ValueError("That control index is missing from the snapshot.")
        payload = {**control, "page": snapshot["page"], "revision": snapshot["revision"]}
        if args.command == "fill":
            payload["value"] = sys.stdin.read(1025)
            if len(payload["value"]) > 1024:
                raise ValueError("Fill accepts a maximum of 1024 characters from stdin.")
        if args.command == "upload":
            if not stat.S_ISREG(args.file.stat().st_mode):
                raise ValueError("Upload requires a regular local file.")
            with args.file.open("rb") as file:
                content = file.read(1_048_577)
            if len(content) > 1_048_576:
                raise ValueError("Upload accepts files up to 1 MiB.")
            payload["file"] = {
                "name": args.file.name,
                "data": base64.b64encode(content).decode("ascii"),
                "mime": mimetypes.guess_type(args.file.name)[0] or "application/octet-stream",
            }
        execute(args.command, code, payload)


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, KeyError) as error:
        print(f"Firefox Tab Controls: {error}", file=sys.stderr)
        raise SystemExit(1)
