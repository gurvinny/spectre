"""Smoke-test stand-in for the sensor or the web app: answers every request
with which service it is and what the proxy sent. Author: gurvinny"""
import json
import os
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

NAME = os.environ["STUB_NAME"]
PORT = int(os.environ["STUB_PORT"])


class Echo(BaseHTTPRequestHandler):
    def do_GET(self):
        body = json.dumps({"service": NAME, "path": self.path,
                           "headers": {k.lower(): v for k, v in self.headers.items()}}).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *args):
        pass


ThreadingHTTPServer(("0.0.0.0", PORT), Echo).serve_forever()
