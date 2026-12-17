"""One-shot loopback fixture for the desktop export and consent tests."""
from contextlib import closing
import json
from pathlib import Path
import secrets
import sqlite3
import sys
from wsgiref.simple_server import make_server

from receiver import LocalHandler, make_application


if __name__ == "__main__":
    database = Path(sys.argv[1])
    app = make_application(database, secrets.token_hex())
    with make_server("127.0.0.1", 0, app, handler_class=LocalHandler) as server:
        print(server.server_port, flush=True)
        server.timeout = 15
        server.handle_request()
    with closing(sqlite3.connect(database)) as db:
        row = db.execute("SELECT id, stage, cause, platform, arch, description FROM reports").fetchone()
        print(json.dumps(row))
