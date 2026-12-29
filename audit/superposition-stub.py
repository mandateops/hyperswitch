import email.utils
import http.server
import json

class Handler(http.server.BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def _respond(self):
        length = int(self.headers.get("Content-Length", "0"))
        if length > 0:
            self.rfile.read(length)
        path = self.path.split("?", 1)[0]
        if "experiment" in path:
            payload = {"experiments": [], "experiment_groups": []}
        else:
            payload = {
                "contexts": [],
                "overrides": {},
                "default_configs": {},
                "dimensions": {},
            }
        raw = json.dumps(payload).encode("utf-8")
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(raw)))
        self.send_header("last-modified", "2026-01-01T00:00:00Z")
        self.send_header("x-config-version", "1")
        self.end_headers()
        self.wfile.write(raw)

    def do_GET(self):
        self._respond()

    def do_POST(self):
        self._respond()

    def log_message(self, format, *args):
        pass

if __name__ == "__main__":
    http.server.ThreadingHTTPServer(("0.0.0.0", 8080), Handler).serve_forever()
