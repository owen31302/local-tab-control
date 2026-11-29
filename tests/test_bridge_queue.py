import json
import runpy
import unittest
from io import BytesIO
from pathlib import Path


BRIDGE = Path(__file__).resolve().parents[1] / "firefox-tab-bridge" / "bridge.py"


class BridgeQueueTests(unittest.TestCase):
    def setUp(self):
        self.handler_type = runpy.run_path(str(BRIDGE))["BridgeHandler"]
        self.handler_type.do_POST.__globals__["CODE"] = "test-pairing"

    def post(self, route, payload=None):
        body = b"" if payload is None else json.dumps(payload).encode()
        handler = self.handler_type.__new__(self.handler_type)
        handler.path = route
        handler.headers = {"Content-Length": str(len(body)), "Authorization": "Bearer test-pairing"}
        handler.rfile = BytesIO(body)
        responses = []
        handler.respond = lambda status, data=b"": responses.append((status, data))
        handler.send_error = lambda status, message=None: responses.append((status, b""))
        handler.do_POST()
        self.assertEqual(len(responses), 1)
        status, data = responses[0]
        return status, json.loads(data) if data else None

    def test_shortcut_does_not_overwrite_queued_command_and_receipt(self):
        status, queued = self.post("/queue/list-tabs", {})
        self.assertEqual(status, 202)
        command_id = queued["id"]
        self.assertEqual(self.post("/queue/top"), (409, None))

        self.assertEqual(self.post(f"/receipt/{command_id}"), (202, None))
        self.assertEqual(self.post("/poll"), (200, {
            "action": "list-tabs", "id": command_id, "options": {},
        }))
        self.assertEqual(self.post("/poll"), (200, {"action": None}))

        result = {"tabs": [{"id": 5}]}
        self.assertEqual(self.post(f"/result/{command_id}", result), (204, None))
        self.assertEqual(self.post(f"/receipt/{command_id}"), (200, result))
        self.assertEqual(self.post(f"/receipt/{command_id}"), (404, None))

        self.assertEqual(self.post("/queue/top"), (204, None))
        self.assertEqual(self.post("/poll"), (200, {"action": "top"}))
