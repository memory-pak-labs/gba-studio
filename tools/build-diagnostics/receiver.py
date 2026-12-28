"""WSGI receiver for the GBA Studio diagnostics protocol (schema 1)."""
import base64
from contextlib import closing
from datetime import datetime, timedelta, timezone
from hmac import compare_digest
from html import escape
import json
import os
from pathlib import Path
import re
import sqlite3
from wsgiref.simple_server import make_server, WSGIRequestHandler


BUILD_STAGES = {"build", "export", "assetc", "web-export", "preflight"}
BUILD_CAUSES = {"INVALID_IMAGE", "MISSING_INPUT", "PERMISSION_DENIED", "UNKNOWN",
          "EWRAM_OVERFLOW", "IWRAM_OVERFLOW", "ROM_OVERFLOW", "INPUTS_CHANGED",
          "TOOLCHAIN_MISSING", "ENGINE_PACK_MISSING", "ASSET_BUDGET", "MISSING_HEADER",
          "LINK_ERROR", "COMPILE_ERROR"}
EXPORT_CAUSES = {"SCENE_EXCEEDS_GBA_BACKGROUND_MAP", "INVALID_TILE_INDEX",
                 "PALETTE_BANK_LIMIT_EXCEEDED", "SPRITE_VRAM_OVERFLOW",
                 "FOUR_BPP_PALETTE_BANK_REQUIRED", "OBJ_SHARED_PALETTE_LIMIT_EXCEEDED",
                 "SPRITE_ASSET_COLOR_MODE_UNSUPPORTED", "SPRITE_ASSET_NOT_TILE_ALIGNED",
                 "SPRITE_FRAME_COLOR_MODE_UNSUPPORTED", "SPRITE_FRAME_NOT_TILE_ALIGNED",
                 "SPRITE_METASPRITE_PART_LIMIT_EXCEEDED", "SPRITE_METASPRITE_PART_NOT_TILE_ALIGNED",
                 "TERRAIN_INVALID"}
ASSETC_INPUT_CAUSES = {"INVALID_PNG_DIMENSIONS", "SPRITE_PALETTE_OVERFLOW",
                       "UNSUPPORTED_WAV_BIT_DEPTH", "UNSUPPORTED_WAV_CHANNELS",
                       "INVALID_WAV", "SPRITE_FRAME_MISMATCH", "TILE_SOURCE_OUT_OF_RANGE"}
RUNTIME_CAUSES = {"SESSION_INTERRUPTED", "WINDOW_UNRESPONSIVE", "RENDERER_CRASHED",
                  "RENDERER_OOM", "RENDERER_KILLED", "RENDERER_EXIT"}
MANUAL_DESCRIPTION_LIMIT = 400
INVALID_DESCRIPTION = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]")
VERSION = re.compile(r"[0-9]{1,5}(?:\.[0-9]{1,5}){2}(?:-(?:alpha|beta|rc)\.[0-9]{1,5})?")
UUID4 = re.compile(r"[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}")


def valid(report):
    keys = {"schema", "id", "stage", "cause", "editor", "platform", "arch"}
    if not isinstance(report, dict) or not keys <= report.keys() or report.keys() - keys - {"description"}:
        return False
    if type(report["schema"]) is not int or report["schema"] != 1:
        return False
    if any(not isinstance(report[k], str) for k in keys - {"schema"}):
        return False
    stage, cause = report["stage"], report["cause"]
    if stage == "manual":
        description = report.get("description")
        if not isinstance(description, str) or not description.strip():
            return False
        try:
            if len(description.encode("utf-16-le")) // 2 > MANUAL_DESCRIPTION_LIMIT or INVALID_DESCRIPTION.search(description):
                return False
        except UnicodeError:
            return False
    elif "description" in report:
        return False
    valid_cause = (stage in BUILD_STAGES and cause in BUILD_CAUSES
                   or stage in {"export", "web-export"} and cause in EXPORT_CAUSES
                   or stage == "assetc" and cause in ASSETC_INPUT_CAUSES
                   or stage == "runtime" and cause in RUNTIME_CAUSES
                   or stage == "manual" and cause == "USER_REPORTED")
    return (UUID4.fullmatch(report["id"]) and valid_cause
            and (report["editor"] == "unknown" or VERSION.fullmatch(report["editor"]))
            and report["platform"] in {"darwin", "win32", "linux", "unknown"}
            and report["arch"] in {"x64", "arm64", "ia32", "unknown"})


def dashboard(rows, descriptions):
    headings = ["Etapa", "Código", "Versão", "Sistema", "Arquitetura", "Ocorrências", "Última falha (UTC)"]
    items = "".join("<tr>" + "".join(f"<td>{escape(str(cell))}</td>" for cell in row) + "</tr>" for row in rows)
    notes = "".join(f"<li><strong>{escape(editor)} · {escape(platform)} · {escape(day)}</strong>"
                    f"<p>{escape(description)}</p></li>" for editor, platform, day, description in descriptions)
    return ("""<!doctype html><html lang="pt-BR"><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<title>Relatórios de falhas · GBA Studio</title><style>
body{background:#151922;color:#edf1f6;font:16px system-ui;margin:clamp(1rem,5vw,5rem)}
h1{font-size:clamp(1.7rem,4vw,3rem);margin:.3em 0}p{color:#b9c4d1}section{overflow:auto}
table{border-collapse:collapse;width:100%;margin-top:1rem}td,th{text-align:left;padding:.8rem;border-bottom:1px solid #38404d}
th{color:#9bdccb;font-size:.9rem}.descriptions p{white-space:pre-wrap;overflow-wrap:anywhere}
.descriptions li{padding:.6rem}</style><main><p>GBA Studio</p><h1>Relatórios de falhas</h1>
<p>Ocorrências recebidas nos últimos 30 dias, agrupadas por diagnóstico.</p><section>"""
            + ("<table><thead><tr>" + "".join(f"<th>{h}</th>" for h in headings)
               + "</tr></thead><tbody>" + items + "</tbody></table>" if items else "<p>Nenhuma ocorrência nesse período.</p>")
            + "</section>"
            + ("<section class='descriptions'><h2>Descrições enviadas manualmente</h2><ul>" + notes + "</ul></section>" if notes else "")
            + "</main></html>").encode()


def make_application(database, admin_password):
    if not admin_password:
        raise ValueError("Configure GBA_DIAGNOSTICS_ADMIN_PASSWORD.")
    auth = b"Basic " + base64.b64encode(("team:" + admin_password).encode())
    with closing(sqlite3.connect(database)) as db:
        db.execute("BEGIN IMMEDIATE")
        db.execute("""CREATE TABLE IF NOT EXISTS reports
                   (id TEXT PRIMARY KEY, day TEXT NOT NULL, stage TEXT NOT NULL, cause TEXT NOT NULL,
                    editor TEXT NOT NULL, platform TEXT NOT NULL, arch TEXT NOT NULL, description TEXT)""")
        if "description" not in {column[1] for column in db.execute("PRAGMA table_info(reports)")}:
            db.execute("ALTER TABLE reports ADD COLUMN description TEXT")
        db.execute("CREATE INDEX IF NOT EXISTS reports_day ON reports(day)")
        db.commit()

    def application(env, start):
        def respond(status, body=b"", headers=()):
            start(status, [("Cache-Control", "no-store"), ("X-Content-Type-Options", "nosniff"),
                           ("Content-Length", str(len(body))), *headers])
            return [body]

        path = env.get("PATH_INFO")
        today = datetime.now(timezone.utc).date()
        cutoff = (today - timedelta(days=29)).isoformat()
        if path == "/admin":
            if not compare_digest(env.get("HTTP_AUTHORIZATION", "").encode(), auth):
                return respond("401 Unauthorized", headers=[("WWW-Authenticate", 'Basic realm="GBA Studio"')])
            if env.get("REQUEST_METHOD") != "GET":
                return respond("405 Method Not Allowed", headers=[("Allow", "GET")])
            with closing(sqlite3.connect(database)) as db, db:
                db.execute("DELETE FROM reports WHERE day < ?", (cutoff,))
                rows = db.execute("""SELECT stage, cause, editor, platform, arch, COUNT(*) AS total, MAX(day)
                                   FROM reports GROUP BY stage, cause, editor, platform, arch
                                   ORDER BY total DESC, MAX(day) DESC, stage, cause, editor, platform, arch""")
                descriptions = db.execute("""SELECT editor, platform, day, description FROM reports
                                              WHERE stage = 'manual' AND description IS NOT NULL
                                              ORDER BY day DESC, rowid DESC LIMIT 100""")
                return respond("200 OK", dashboard(rows, descriptions), [("Content-Type", "text/html; charset=utf-8"),
                               ("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'")])
        if path != "/v1/reports":
            return respond("404 Not Found")
        if env.get("REQUEST_METHOD") != "POST":
            return respond("405 Method Not Allowed", headers=[("Allow", "POST")])
        if env.get("CONTENT_TYPE", "").split(";")[0].strip() != "application/json":
            return respond("415 Unsupported Media Type")
        length = env.get("CONTENT_LENGTH", "")
        if not length or not length.isascii() or not length.isdecimal():
            return respond("411 Length Required")
        if len(length) > 4 or int(length) > 2048:
            return respond("413 Payload Too Large")
        try:
            report = json.loads(env["wsgi.input"].read(int(length)))
        except (ValueError, RecursionError):
            return respond("400 Bad Request")
        if not valid(report):
            return respond("400 Bad Request")
        with closing(sqlite3.connect(database)) as db, db:
            db.execute("DELETE FROM reports WHERE day < ?", (cutoff,))
            db.execute("""INSERT INTO reports (id, day, stage, cause, editor, platform, arch, description)
                       VALUES (:id, :day, :stage, :cause, :editor, :platform, :arch, :description) ON CONFLICT(id) DO NOTHING""",
                       {**report, "day": today.isoformat(), "description": report.get("description")})
        return respond("204 No Content")
    return application


class LocalHandler(WSGIRequestHandler):
    def log_request(self, code="-", size="-"):
        pass  # Access logs would retain client IPs.


if __name__ == "__main__":
    os.umask(0o077)
    application = make_application(Path(os.environ["GBA_DIAGNOSTICS_DB"]), os.environ["GBA_DIAGNOSTICS_ADMIN_PASSWORD"])
    with make_server("127.0.0.1", int(os.environ.get("PORT", "8787")), application, handler_class=LocalHandler) as server:
        server.serve_forever()
