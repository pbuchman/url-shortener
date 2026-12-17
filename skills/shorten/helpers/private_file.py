"""Private subprocess protocol for an owner-only POSIX credential file."""
import json
import os
from pathlib import Path
import stat
import sys


path = Path(__file__).with_name("access.json")
with os.fdopen(os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK), encoding="utf-8") as source:
    info = os.fstat(source.fileno())
    if (not stat.S_ISREG(info.st_mode) or info.st_uid != os.getuid()
            or stat.S_IMODE(info.st_mode) != 0o600):
        sys.exit(1)
    data = json.load(source)
if not isinstance(data, dict) or data.get("origin") != sys.argv[1]:
    sys.exit(1)
json.dump(data, sys.stdout)
