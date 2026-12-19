"""One-shot loopback fixture for the desktop export and consent tests."""
from contextlib import closing
import json
from pathlib import Path
import secrets
from socketserver import TCPServer
import sqlite3
import sys
from wsgiref.simple_server import WSGIServer, make_server

from receiver import LocalHandler, make_application


class LoopbackServer(WSGIServer):
    def server_bind(self):
        # HTTPServer normally resolves the hostname before exposing the port.
        # This fixture binds only to a numeric loopback address, even on offline hosts.
        TCPServer.server_bind(self)
        self.server_name, self.server_port = self.server_address
        self.setup_environ()


if __name__ == "__main__":
    database = Path(sys.argv[1])
    app = make_application(database, secrets.token_hex())
    with make_server("127.0.0.1", 0, app, server_class=LoopbackServer, handler_class=LocalHandler) as server:
        print(server.server_port, flush=True)
        server.timeout = 15
        server.handle_request()
    with closing(sqlite3.connect(database)) as db:
        row = db.execute("SELECT id, stage, cause, platform, arch, description FROM reports").fetchone()
        print(json.dumps(row))
