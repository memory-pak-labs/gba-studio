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

    def test_export_budget_causes_are_scoped_and_private(self):
        causes = ("SCENE_EXCEEDS_GBA_BACKGROUND_MAP", "INVALID_TILE_INDEX",
                  "PALETTE_BANK_LIMIT_EXCEEDED", "SPRITE_VRAM_OVERFLOW",
                  "FOUR_BPP_PALETTE_BANK_REQUIRED", "OBJ_SHARED_PALETTE_LIMIT_EXCEEDED",
                  "SPRITE_ASSET_COLOR_MODE_UNSUPPORTED", "SPRITE_ASSET_NOT_TILE_ALIGNED",
                  "SPRITE_FRAME_COLOR_MODE_UNSUPPORTED", "SPRITE_FRAME_NOT_TILE_ALIGNED",
                  "SPRITE_METASPRITE_PART_LIMIT_EXCEEDED", "SPRITE_METASPRITE_PART_NOT_TILE_ALIGNED",
                  "TERRAIN_INVALID")
        for cause in causes:
            for stage in ("export", "web-export"):
                report = {**self.report, "id": str(uuid4()), "cause": cause, "stage": stage}
                self.assertEqual(self.request(report={**report, "scene": "private"})[0], 400)
                self.assertEqual(self.request(report={**report, "description": "private"})[0], 400)
                for other in ("build", "assetc", "preflight", "runtime"):
                    self.assertEqual(self.request(report={**report, "stage": other})[0], 400)
                self.assertEqual(self.request(report=report)[0], 204)
                self.assertEqual(self.request(report=report)[0], 204)
        with sqlite3.connect(self.database) as db:
            self.assertEqual(db.execute("SELECT COUNT(*) FROM reports").fetchone()[0], 2 * len(causes))

    def test_groups_assetc_input_causes_without_accepting_filenames(self):
        causes = ("INVALID_PNG_DIMENSIONS", "SPRITE_PALETTE_OVERFLOW",
                  "UNSUPPORTED_WAV_BIT_DEPTH", "UNSUPPORTED_WAV_CHANNELS",
                  "INVALID_WAV", "SPRITE_FRAME_MISMATCH", "TILE_SOURCE_OUT_OF_RANGE")
        for cause in causes:
            report = {**self.report, "id": str(uuid4()), "cause": cause}
            self.assertEqual(self.request(report={**report, "filename": "private.png"})[0], 400)
            for other in ("build", "export", "web-export", "preflight", "runtime"):
                self.assertEqual(self.request(report={**report, "stage": other})[0], 400)
            self.assertEqual(self.request(report=report)[0], 204)
        with sqlite3.connect(self.database) as db:
            rows = db.execute("SELECT cause, COUNT(*) FROM reports GROUP BY cause ORDER BY cause").fetchall()
        self.assertEqual(rows, [(cause, 1) for cause in sorted(causes)])

    def test_accepts_runtime_reports_and_shows_only_escaped_manual_descriptions(self):
        auth = "Basic " + base64.b64encode(b"team:team-password").decode()
        runtime = {**self.report, "stage": "runtime", "cause": "WINDOW_UNRESPONSIVE"}
        manual = {**self.report, "id": str(uuid4()), "stage": "manual", "cause": "USER_REPORTED",
                  "description": "<script>alert(1)</script>\nDescrição digitada"}
        self.assertEqual(self.request(report=runtime)[0], 204)
        self.assertEqual(self.request(report=manual)[0], 204)
        self.assertEqual(self.request(report=manual)[0], 204)
        self.assertEqual(self.request(report={**runtime, "description": "log privado"})[0], 400)
        self.assertEqual(self.request(report={**manual, "description": "a" * 401})[0], 400)
        self.assertEqual(self.request(report={**manual, "cause": "WINDOW_UNRESPONSIVE"})[0], 400)
        self.assertNotIn("Descrição digitada", self.request("/admin", method="GET")[1])
        page = self.request("/admin", method="GET", auth=auth)[1]
        self.assertIn("WINDOW_UNRESPONSIVE", page)
        self.assertIn("&lt;script&gt;alert(1)&lt;/script&gt;", page)
        self.assertNotIn("<script>", page)
        self.assertEqual(page.count("Descrição digitada"), 1)

    def test_existing_database_is_migrated_without_losing_reports(self):
        legacy = self.database.with_name("legacy.sqlite")
        with sqlite3.connect(legacy) as db:
            db.execute("CREATE TABLE reports (id TEXT PRIMARY KEY, day TEXT NOT NULL, stage TEXT NOT NULL, "
                       "cause TEXT NOT NULL, editor TEXT NOT NULL, platform TEXT NOT NULL, arch TEXT NOT NULL)")
            db.execute("INSERT INTO reports VALUES (?, date('now'), 'assetc', 'INVALID_IMAGE', '0.1.0-rc.8', 'win32', 'x64')",
                       (self.report["id"],))
        self.app = make_application(legacy, "team-password")
        auth = "Basic " + base64.b64encode(b"team:team-password").decode()
        self.assertIn("INVALID_IMAGE", self.request("/admin", method="GET", auth=auth)[1])
