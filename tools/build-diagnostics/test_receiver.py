import base64
from io import BytesIO
import json
import sqlite3
from pathlib import Path
import tempfile
import unittest
from uuid import uuid4

from receiver import make_application


class ReceiverTests(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.database = Path(directory.name) / "reports.sqlite"
        self.app = make_application(self.database, "team-password")
        self.report = dict(schema=1, id=str(uuid4()), stage="assetc", cause="INVALID_IMAGE",
                           editor="0.1.0-rc.8", platform="win32", arch="x64")

    def request(self, path="/v1/reports", report=None, auth="", method="POST", length=None):
        body = json.dumps(self.report if report is None else report).encode()
        env = dict(PATH_INFO=path, REQUEST_METHOD=method, CONTENT_TYPE="application/json",
                   CONTENT_LENGTH=str(len(body)) if length is None else length,
                   HTTP_AUTHORIZATION=auth)
        env["wsgi.input"] = BytesIO(body)
        result = []
        data = b"".join(self.app(env, lambda status, headers: result.append(status)))
        return int(result[0].split()[0]), data.decode()

    def test_manual_and_automatic_retries_count_once(self):
        self.assertEqual(self.request()[0], 204)
        self.assertEqual(self.request()[0], 204)
        self.assertEqual(self.request(report={**self.report, "id": str(uuid4())})[0], 204)
        auth = "Basic " + base64.b64encode(b"team:team-password").decode()
        code, page = self.request("/admin", method="GET", auth=auth)
        self.assertEqual(code, 200)
        self.assertIn("INVALID_IMAGE", page)
        self.assertIn("<td>2</td>", page)
        self.assertNotIn(self.report["id"], page)

    def test_receiver_discards_expired_occurrences_on_next_write(self):
        self.assertEqual(self.request()[0], 204)
        with sqlite3.connect(self.database) as db:
            db.execute("UPDATE reports SET day='2000-01-01'")
        self.assertEqual(self.request(report={**self.report, "id": str(uuid4())})[0], 204)
        with sqlite3.connect(self.database) as db:
            self.assertEqual(db.execute("SELECT COUNT(*) FROM reports").fetchone()[0], 1)

    def test_dashboard_is_private_and_input_is_allowlisted(self):
        self.assertEqual(self.request("/admin", method="GET")[0], 401)
        self.assertEqual(self.request("/admin", method="GET", auth="Basic invalid")[0], 401)
        for field, value in [("log", "/Users/private"), ("editor", "0.1.0-secret"), ("cause", "free text"),
                             ("stage", "private path"), ("platform", "custom"), ("id", "not uuid"),
                             ("schema", True)]:
            with self.subTest(field=field):
                self.assertEqual(self.request(report={**self.report, field: value})[0], 400)
        self.assertEqual(self.request(report={"cause": "UNKNOWN"})[0], 400)
        self.assertEqual(self.request(length="9000")[0], 413)
        self.assertEqual(self.request(method="GET")[0], 405)
