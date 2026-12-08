"""WSGI receiver for the GBA Studio build diagnostics protocol (schema 1)."""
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


STAGES = {"build", "export", "assetc", "web-export", "preflight"}
CAUSES = {"INVALID_IMAGE", "MISSING_INPUT", "PERMISSION_DENIED", "UNKNOWN",
          "EWRAM_OVERFLOW", "IWRAM_OVERFLOW", "ROM_OVERFLOW", "INPUTS_CHANGED",
          "TOOLCHAIN_MISSING", "ENGINE_PACK_MISSING", "ASSET_BUDGET", "MISSING_HEADER",
          "LINK_ERROR", "COMPILE_ERROR"}
VERSION = re.compile(r"[0-9]{1,5}(?:\.[0-9]{1,5}){2}(?:-(?:alpha|beta|rc)\.[0-9]{1,5})?")
UUID4 = re.compile(r"[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}")


def valid(report):
    keys = {"schema", "id", "stage", "cause", "editor", "platform", "arch"}
    if not isinstance(report, dict) or set(report) != keys:
        return False
    if type(report["schema"]) is not int or report["schema"] != 1:
        return False
    if any(not isinstance(report[k], str) for k in keys - {"schema"}):
        return False
    return (UUID4.fullmatch(report["id"]) and report["stage"] in STAGES and report["cause"] in CAUSES
            and (report["editor"] == "unknown" or VERSION.fullmatch(report["editor"]))
            and report["platform"] in {"darwin", "win32", "linux", "unknown"}
            and report["arch"] in {"x64", "arm64", "ia32", "unknown"})


def dashboard(rows):
    headings = ["Etapa", "Código", "Versão", "Sistema", "Arquitetura", "Ocorrências", "Última falha (UTC)"]
    items = "".join("<tr>" + "".join(f"<td>{escape(str(cell))}</td>" for cell in row) + "</tr>" for row in rows)
    return ("""<!doctype html><html lang="pt-BR"><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<title>Falhas de compilação · GBA Studio</title><style>
body{background:#151922;color:#edf1f6;font:16px system-ui;margin:clamp(1rem,5vw,5rem)}
h1{font-size:clamp(1.7rem,4vw,3rem);margin:.3em 0}p{color:#b9c4d1}section{overflow:auto}
table{border-collapse:collapse;width:100%;margin-top:1rem}td,th{text-align:left;padding:.8rem;border-bottom:1px solid #38404d}
th{color:#9bdccb;font-size:.9rem}</style><main><p>GBA Studio</p><h1>Falhas de compilação e exportação</h1>
<p>Ocorrências recebidas nos últimos 30 dias, agrupadas por diagnóstico.</p><section>"""
            + ("<table><thead><tr>" + "".join(f"<th>{h}</th>" for h in headings)
               + "</tr></thead><tbody>" + items + "</tbody></table>" if items else "<p>Nenhuma ocorrência nesse período.</p>")
            + "</section></main></html>").encode()


def make_application(database, admin_password):
    if not admin_password:
        raise ValueError("Configure GBA_DIAGNOSTICS_ADMIN_PASSWORD.")
    auth = b"Basic " + base64.b64encode(("team:" + admin_password).encode())
    with closing(sqlite3.connect(database)) as db:
        db.execute("""CREATE TABLE IF NOT EXISTS reports
                   (id TEXT PRIMARY KEY, day TEXT NOT NULL, stage TEXT NOT NULL, cause TEXT NOT NULL,
                    editor TEXT NOT NULL, platform TEXT NOT NULL, arch TEXT NOT NULL)""")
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
                return respond("200 OK", dashboard(rows), [("Content-Type", "text/html; charset=utf-8"),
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
            db.execute("""INSERT INTO reports (id, day, stage, cause, editor, platform, arch)
                       VALUES (:id, :day, :stage, :cause, :editor, :platform, :arch) ON CONFLICT(id) DO NOTHING""",
                       {**report, "day": today.isoformat()})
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
