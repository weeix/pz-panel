#!/usr/bin/env python3
"""Ask the local Project Zomboid server how many players are on, and report it to the panel."""
import json
import os
import socket
import urllib.request

QUERY = b"\xff\xff\xff\xffTSource Engine Query\x00"


def parse(data):
    """Return (players, max) from an A2S_INFO reply."""
    if data[4:5] != b"I":
        raise ValueError("not an A2S_INFO reply")
    # name, map, folder and game are null-terminated; a 2-byte app ID follows.
    rest = data[6:].split(b"\0", 4)[4]
    return rest[2], rest[3]


def ask(host, port):
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
        s.settimeout(3)
        s.connect((host, port))
        s.send(QUERY)
        data = s.recv(4096)
        if data[4:5] == b"A":  # challenge: repeat the query with the token appended
            s.send(QUERY + data[5:9])
            data = s.recv(4096)
        return parse(data)


def main():
    players = most = None  # None tells the panel "unknown", which never counts as empty
    for _ in range(3):
        try:
            players, most = ask(os.environ.get("PZ_HOST", "127.0.0.1"), int(os.environ.get("PZ_PORT", "16261")))
            break
        except (OSError, ValueError, IndexError) as e:
            print("A2S failed:", e)
    req = urllib.request.Request(
        os.environ["PANEL_URL"] + "/api/heartbeat",
        json.dumps({"players": players, "max": most}).encode(),
        {
            "Authorization": "Bearer " + os.environ["WATCH_TOKEN"],
            "Content-Type": "application/json",
            "User-Agent": "pz-watch",
        },
    )
    with urllib.request.urlopen(req, timeout=20) as res:
        print(f"players={players}/{most}", res.read().decode())


if __name__ == "__main__":
    main()
