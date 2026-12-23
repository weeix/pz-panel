"""Runs the watcher against a fake game server and a fake panel."""
import http.server
import json
import os
import socket
import subprocess
import sys
import threading
import unittest
from pathlib import Path

WATCHER = Path(__file__).resolve().parent.parent / "public/watcher/pz-watch.py"
INFO = b"\xff\xff\xff\xffI\x11name\0map\0zomboid\0game\0\x00\x00" + bytes([3, 8]) + b"\0rest"
CHALLENGE = b"\xff\xff\xff\xffA\x01\x02\x03\x04"


def game(replies):
    """Answer each query with replies(query). Returns the port."""
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    s.bind(("127.0.0.1", 0))

    def loop():
        while True:
            data, client = s.recvfrom(4096)
            s.sendto(replies(data), client)

    threading.Thread(target=loop, daemon=True).start()
    return s.getsockname()[1]


def report(port):
    """Run the watcher once and return what the panel received: (token header, body)."""
    got = []

    class Panel(http.server.BaseHTTPRequestHandler):
        def do_POST(self):
            got.append((self.headers["Authorization"], json.loads(self.rfile.read(int(self.headers["Content-Length"])))))
            self.send_response(200)
            self.end_headers()
            self.wfile.write(b"{}")

        def log_message(self, *args):
            pass

    with http.server.HTTPServer(("127.0.0.1", 0), Panel) as server:
        threading.Thread(target=server.handle_request, daemon=True).start()
        env = {**os.environ, "PANEL_URL": f"http://127.0.0.1:{server.server_port}", "WATCH_TOKEN": "w", "PZ_PORT": str(port)}
        subprocess.run([sys.executable, str(WATCHER)], env=env, check=True, capture_output=True, timeout=30)
    return got[0]


class Watcher(unittest.TestCase):
    def test_counts_players_after_a_challenge(self):
        port = game(lambda q: INFO if q.endswith(b"\x01\x02\x03\x04") else CHALLENGE)
        self.assertEqual(report(port), ("Bearer w", {"players": 3, "max": 8}))

    def test_reports_unknown_not_zero_when_the_reply_is_garbage(self):
        self.assertEqual(report(game(lambda q: b"nonsense"))[1], {"players": None, "max": None})

    def test_reports_unknown_when_nothing_listens(self):
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
            s.bind(("127.0.0.1", 0))
            port = s.getsockname()[1]
        self.assertEqual(report(port)[1], {"players": None, "max": None})


class Installer(unittest.TestCase):
    def test_refuses_to_send_the_token_over_http(self):
        run = subprocess.run(["bash", str(WATCHER.with_name("install.sh")), "http://panel.test"], capture_output=True, text=True, timeout=30)
        self.assertEqual((run.returncode, run.stderr), (1, "The panel address must start with https://\n"))


if __name__ == "__main__":
    unittest.main()
