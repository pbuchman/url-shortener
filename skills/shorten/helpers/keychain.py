"""Private subprocess protocol for the macOS login Keychain."""
import json
import subprocess
import sys
from urllib.parse import urlsplit


def read(key):
    return subprocess.run(
        ["/usr/bin/security", "find-generic-password", "-s", "shorten:" + host, "-a", key, "-w"],
        check=True, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, stdin=subprocess.DEVNULL, timeout=15,
    ).stdout.decode("ascii").strip()


host = urlsplit(sys.argv[1]).hostname
json.dump({"origin": sys.argv[1], "client-id": read("client-id"),
           "client-secret": read("client-secret")}, sys.stdout)
