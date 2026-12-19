#!/usr/bin/env python3
"""Manage a short link. Supply a destination on stdin, never in arguments."""

import argparse
import http.client
import json
import os
from pathlib import Path
import re
import ssl
import stat
import subprocess
import sys
from urllib.parse import urlsplit


ALIAS = re.compile(r"[A-Za-z0-9_-]{3,64}")
UTC = re.compile(r"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z")
FAILURES = (OSError, ValueError, subprocess.SubprocessError, http.client.HTTPException)


class Parser(argparse.ArgumentParser):
    def error(self, message):
        # argparse normally echoes even a mistakenly supplied signed URL.
        self.exit(1, "Invalid arguments. See --help; create reads one HTTPS URL from stdin.\n")


def alias(value):
    if not isinstance(value, str) or not ALIAS.fullmatch(value) or value.lower() in {"api", "cdn-cgi"}:
        raise ValueError("Invalid alias")
    return value


def positive(value):
    seconds = int(value)
    if seconds < 1:
        raise ValueError("Expected positive seconds")
    return seconds


def arguments():
    parser = Parser(description=__doc__, allow_abbrev=False)
    commands = parser.add_subparsers(dest="action", required=True)
    create = commands.add_parser("create", allow_abbrev=False, help="Shorten one URL from stdin.")
    create.add_argument("--alias", type=alias)
    mode = create.add_mutually_exclusive_group()
    mode.add_argument("--ttl-seconds", type=positive)
    mode.add_argument("--expires-at", help="RFC 3339 timestamp with an explicit time zone.")
    mode.add_argument("--permanent", action="store_true")
    for action in ("inspect", "revoke"):
        commands.add_parser(action).add_argument("alias", type=alias)
    return parser.parse_args()


def private_path(path, kind):
    info = path.lstat()
    if not kind(info.st_mode) or info.st_uid != os.getuid() or info.st_mode & 0o077:
        raise ValueError("Expected a private path")
    return path


def configuration():
    directory = private_path(Path.home() / ".config" / "shorten", stat.S_ISDIR)
    path = private_path(directory / "config.json", stat.S_ISREG)
    data = json.loads(path.read_text(encoding="utf-8"))
    origin = data.get("origin") if isinstance(data, dict) else None
    if not isinstance(origin, str) or not re.fullmatch(r"https://[a-z0-9-]+(?:\.[a-z0-9-]+)+", origin):
        raise ValueError("Expected an HTTPS origin")
    ca_file = data.get("caFile")
    if ca_file is not None and (not isinstance(ca_file, str) or not Path(ca_file).is_absolute()):
        raise ValueError("Expected an absolute CA bundle path")
    return origin, ca_file, private_path(directory / "credentials.py", stat.S_ISREG)


def create_body(args, host):
    target = sys.stdin.read(32769).removesuffix("\n").removesuffix("\r")
    parsed = urlsplit(target)
    if (not re.fullmatch(r"https://[!-~]+", target, re.IGNORECASE | re.ASCII) or
            not parsed.hostname or parsed.hostname.rstrip(".") == host or
            parsed.username is not None or "\\" in target):
        raise ValueError("Expected a serialized HTTPS URL")
    body = {"url": target}
    if args.alias is not None:
        body["alias"] = args.alias
    if args.ttl_seconds is not None:
        body["ttlSeconds"] = args.ttl_seconds
    elif args.expires_at is not None:
        body["expiresAt"] = args.expires_at
    elif args.permanent:
        body["permanent"] = True
    payload = json.dumps(body, separators=(",", ":")).encode()
    if len(payload) > 32768:
        raise ValueError("Request too large")
    return target, payload


def access_credentials(helper, origin):
    output = subprocess.run(
        [sys.executable, "-I", "-B", str(helper), origin], check=True, timeout=35,
        stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
    ).stdout
    data = json.loads(output)
    if not isinstance(data, dict) or data.get("origin") != origin:
        raise ValueError("Credential origin mismatch")
    pair = data.get("client-id"), data.get("client-secret")
    if not all(isinstance(value, str) and re.fullmatch(r"[!-~]+", value) for value in pair):
        raise ValueError("Invalid credentials")
    return pair


def exchange(context, host, method, path, body=None, headers=None):
    conn = http.client.HTTPSConnection(host, timeout=12, context=context)
    try:
        conn.request(method, path, body=body, headers=headers or {})
        response = conn.getresponse()
        raw = response.read(8192) if response.status in (200, 201) else b""
        return response.status, raw, response.getheader("Location")
    finally:
        conn.close()


def metadata(raw, origin, requested):
    data = json.loads(raw)
    if not isinstance(data, dict):
        raise ValueError("Invalid response")
    name = alias(data.get("alias"))
    if requested is not None and requested != name:
        raise ValueError("Unexpected alias")
    if data.get("shortUrl") != origin + "/" + name or data.get("status") not in ("active", "expired", "revoked"):
        raise ValueError("Unexpected metadata")
    for key in ("createdAt", "expiresAt", "revokedAt"):
        if key != "createdAt" and key in data and data[key] is None:
            continue
        if not isinstance(data.get(key), str) or not UTC.fullmatch(data[key]):
            raise ValueError("Invalid timestamp")
    return {key: data[key] for key in ("alias", "shortUrl", "status", "createdAt", "expiresAt", "revokedAt")}


def run(args):
    origin, ca_file, helper = configuration()
    host = urlsplit(origin).hostname
    action = args.action
    method = {"create": "POST", "inspect": "GET", "revoke": "DELETE"}[action]
    path = "/api/links"
    body = target = None
    if action == "create":
        target, body = create_body(args, host)
    else:
        path += "/" + args.alias
    context = ssl.create_default_context(cafile=ca_file)
    client_id, secret = access_credentials(helper, origin)
    headers = {
        "CF-Access-Client-Id": client_id,
        "CF-Access-Client-Secret": secret,
        "Content-Type": "application/json",
    }
    try:
        code, raw, _ = exchange(context, host, method, path, body, headers)
        if code == 503 and action != "inspect":
            return 2, {"status": "uncertain", "httpStatus": code}
        if code != (201 if action == "create" else 200):
            return 1, {"status": "error", "httpStatus": code}
        result = metadata(raw, origin, args.alias)
        if action == "revoke" and result["status"] != "revoked":
            raise ValueError("Revocation unconfirmed")
    except FAILURES:
        if action == "inspect":
            return 1, {"status": "error"}
        return 2, {"status": "uncertain"}
    if action == "create":
        try:
            code, _, location = exchange(context, host, "HEAD", "/" + result["alias"])
            if code != 302 or location != target or result["status"] != "active":
                raise ValueError("Public redirect unverified")
        except FAILURES:
            return 2, {**result, "status": "unverified"}
    return 0, result


def main():
    args = arguments()
    try:
        code, result = run(args)
    except FAILURES:
        code, result = 1, {"status": "error", "message": "Check the input, private configuration and device credentials."}
    print(json.dumps(result))
    return code


if __name__ == "__main__":
    raise SystemExit(main())
