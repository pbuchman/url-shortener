"""Synthetic CLI, helper and HTTP contracts. No external traffic or credentials."""

from contextlib import redirect_stderr, redirect_stdout
import importlib.util
import io
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch


SCRIPT = Path(__file__).resolve().parents[1] / "scripts" / "shorten.py"
SPEC = importlib.util.spec_from_file_location("shorten_cli", SCRIPT)
shorten = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(shorten)
ORIGIN = "https://s.example.com"
TARGET = "https://example.com/doc?sig=private%2Fvalue&x=a+b#anchor"
EXPIRY = "2030-01-03T00:00:00Z"


class Response:
    def __init__(self, status, data=None, location=None):
        self.status = status
        self.payload = json.dumps(data).encode()
        self.location = location

    def read(self, size):
        return self.payload[:size]

    def getheader(self, name):
        return self.location if name.lower() == "location" else None


class ClientTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        home = Path(temp.name)
        self.config = home / ".config" / "shorten" / "config.json"
        self.config.parent.mkdir(parents=True)
        self.config.write_text(json.dumps({"origin": ORIGIN}))
        self.config.chmod(0o600)
        self.config.parent.chmod(0o700)
        self.provider = self.config.with_name("credentials.py")
        self.provider.write_bytes((SCRIPT.parents[1] / "helpers/private_file.py").read_bytes())
        self.provider.chmod(0o600)
        self.real_run = subprocess.run
        self.requests = []
        self.credentials = []
        self.replies = []
        for mock in (
            patch.dict(os.environ, {"HOME": str(home)}),
            patch("subprocess.run", side_effect=self.helper),
            patch("http.client.HTTPSConnection", side_effect=self.connection),
        ):
            mock.start()
            self.addCleanup(mock.stop)

    def helper(self, command, **options):
        self.credentials.append(command)
        self.assertEqual(command, [sys.executable, "-I", "-B", str(self.provider), ORIGIN])
        self.assertEqual(options["stdin"], subprocess.DEVNULL)
        pair = {"origin": ORIGIN, "client-id": "mock-client-id", "client-secret": "mock-client-secret"}
        return subprocess.CompletedProcess(command, 0, json.dumps(pair).encode())

    def connection(self, host, *, timeout, context):
        self.assertEqual(host, "s.example.com")
        self.assertTrue(context.check_hostname)
        self.assertGreater(timeout, 0)
        return self

    def request(self, method, path, body=None, headers=None):
        self.requests.append((method, path, json.loads(body) if body else None, headers or {}))

    def getresponse(self):
        reply = self.replies.pop(0)
        if isinstance(reply, Exception):
            raise reply
        return reply

    def close(self):
        pass

    def invoke(self, *args, stdin=""):
        out, err = io.StringIO(), io.StringIO()
        with patch.object(sys, "argv", [str(SCRIPT), *args]), patch.object(sys, "stdin", io.StringIO(stdin)):
            with redirect_stdout(out), redirect_stderr(err):
                try:
                    code = shorten.main()
                except SystemExit as exc:
                    code = exc.code
        printed = out.getvalue() + err.getvalue()
        for forbidden in ("private%2Fvalue", "mock-client-secret", "mock-client-id", "internal-token"):
            self.assertNotIn(forbidden, printed)
        return code, json.loads(out.getvalue() or "{}")

    def record(self, **overrides):
        return dict({
            "status": "active", "alias": "report", "shortUrl": ORIGIN + "/report",
            "createdAt": "2030-01-01T00:00:00Z", "expiresAt": EXPIRY, "revokedAt": None,
        }, **overrides)

    def test_linux_device_credentials(self):
        path = self.config.parent / "access.json"
        path.parent.chmod(0o700)
        path.write_text(json.dumps({"origin": ORIGIN, "client-id": "mock-client-id",
                                    "client-secret": "mock-client-secret"}))
        path.chmod(0o600)
        with patch("subprocess.run", side_effect=self.real_run):
            self.replies = [Response(200, self.record())]
            self.assertEqual(self.invoke("inspect", "report")[0], 0)
            self.assertEqual(self.credentials, [])
            self.assertEqual(self.requests[0][3]["CF-Access-Client-Secret"], "mock-client-secret")
            path.chmod(0o644)
            self.assertEqual(self.invoke("inspect", "report")[0], 1)
            path.chmod(0o600)
            self.config.write_text(json.dumps({"origin": "https://other.example.com"}))
            self.assertEqual(self.invoke("inspect", "report")[0], 1)
            self.config.write_text(json.dumps({"origin": ORIGIN}))
            path.rename(path.with_suffix(".old"))
            path.symlink_to(path.with_suffix(".old"))
            self.assertEqual(self.invoke("inspect", "report")[0], 1)
            self.assertEqual(len(self.requests), 1)

    def test_unsafe_helper_and_wrong_origin_fail_closed(self):
        self.provider.chmod(0o666)
        self.assertEqual(self.invoke("inspect", "report")[0], 1)
        self.assertEqual(self.credentials, [])
        self.provider.chmod(0o600)
        result = subprocess.CompletedProcess([], 0, b'{"origin":"https://other.example.com","client-id":"id","client-secret":"secret"}')
        with patch("subprocess.run", return_value=result):
            self.assertEqual(self.invoke("inspect", "report")[0], 1)
        self.assertEqual(self.requests, [])

    def test_create_preserves_stdin_and_checks_public_redirect_without_credentials(self):
        self.replies = [Response(201, self.record()), Response(302, location=TARGET)]
        code, result = self.invoke("create", "--ttl-seconds", "172800", "--alias", "report", stdin=TARGET + "\n")
        self.assertEqual((code, result), (0, self.record()))
        method, path, body, headers = self.requests[0]
        self.assertEqual((method, path, body), ("POST", "/api/links", {
            "alias": "report", "ttlSeconds": 172800, "url": TARGET,
        }))
        self.assertEqual({k.lower(): v for k, v in headers.items()}, {
            "cf-access-client-id": "mock-client-id", "cf-access-client-secret": "mock-client-secret",
            "content-type": "application/json",
        })
        self.assertEqual(self.requests[1], ("HEAD", "/report", None, {}))
        self.assertEqual(len(self.requests), 2)

    def test_optional_expiry_modes(self):
        for args, fields in [
            ((), {}), (("--permanent",), {"permanent": True}),
            (("--expires-at", "2030-01-03T01:00:00.999+01:00"), {"expiresAt": "2030-01-03T01:00:00.999+01:00"}),
        ]:
            with self.subTest(args=args):
                expiry = None if "--permanent" in args else EXPIRY
                self.replies = [Response(201, self.record(expiresAt=expiry)), Response(302, location=TARGET)]
                code, result = self.invoke("create", *args, stdin=TARGET)
                self.assertEqual((code, result["expiresAt"]), (0, expiry))
                self.assertGreaterEqual(len(self.requests), 2)
                self.assertEqual(self.requests[-2][2], {"url": TARGET, **fields})

    def test_inspect_and_revoke_return_only_metadata(self):
        for command, method, status in [("inspect", "GET", "active"), ("revoke", "DELETE", "revoked")]:
            record = self.record(status=status, revokedAt=None if method == "GET" else EXPIRY)
            self.replies = [Response(200, dict(record, target_url=TARGET))]
            code, result = self.invoke(command, "report")
            self.assertEqual((code, result), (0, record))
            self.assertEqual(self.requests[-1][:3], (method, "/api/links/report", None))

    def test_invalid_cli_or_stdin_never_uses_helper(self):
        for args, target in [
            (("create", TARGET), ""), (("create",), "http://example.com/"),
            (("create",), TARGET + "\n" + TARGET), (("create", "--alias", "api"), TARGET),
            (("create", "--ttl-seconds", "0"), TARGET), (("create", "--ttl-seconds", "-10"), TARGET),
            (("create", "--permanent", "--ttl-seconds", "60"), TARGET), (("create",), ""),
            (("revoke", "../items"), ""), (("inspect", "a"), ""), (("create",), ORIGIN + "/report"),
            (("create",), "https://user@example.com/"), (("create",), TARGET + ("x" * 32768)),
        ]:
            with self.subTest(args=args):
                self.assertNotEqual(self.invoke(*args, stdin=target)[0], 0)
        self.assertEqual(self.requests, [])
        self.assertEqual(self.credentials, [])

    def test_invalid_config_never_uses_helper(self):
        for origin in ["http://s.example.com", ORIGIN + "/path", "https://user@s.example.com", ORIGIN + "?x=1"]:
            self.config.write_text(json.dumps({"origin": origin}))
            self.assertNotEqual(self.invoke("inspect", "report")[0], 0)
        self.assertEqual(self.credentials, [])

    def test_no_follow_or_output_of_error_bodies(self):
        for status in (302, 400, 401, 403, 404, 409, 503):
            with self.subTest(status=status):
                self.replies = [Response(status, {"message": "internal-token"}, location=TARGET)]
                code, data = self.invoke("create", stdin=TARGET)
                self.assertNotEqual(code, 0)
                self.assertEqual(data["httpStatus"], status)
        self.assertEqual(len(self.requests), 7)

    def test_503_writes_are_uncertain_but_reads_and_conflicts_are_errors(self):
        for args, stdin, method, path, status, expected_code, expected_status in [
            (("create", "--alias", "report"), TARGET, "POST", "/api/links", 503, 2, "uncertain"),
            (("create",), TARGET, "POST", "/api/links", 503, 2, "uncertain"),
            (("revoke", "report"), "", "DELETE", "/api/links/report", 503, 2, "uncertain"),
            (("inspect", "report"), "", "GET", "/api/links/report", 503, 1, "error"),
            (("create", "--alias", "report"), TARGET, "POST", "/api/links", 409, 1, "error"),
        ]:
            with self.subTest(args=args, status=status):
                self.requests.clear()
                self.replies = [Response(status, {"message": "internal-token"}, location=TARGET)]
                result = self.invoke(*args, stdin=stdin)
                self.assertEqual([(r[0], r[1]) for r in self.requests], [(method, path)])
                self.assertEqual(result, (expected_code, {"status": expected_status, "httpStatus": status}))

    def test_lost_reply_is_uncertain_not_retried(self):
        self.replies = [TimeoutError("internal-token")]
        code, result = self.invoke("create", stdin=TARGET)
        self.assertEqual((code, result["status"]), (2, "uncertain"))
        self.assertEqual(len(self.requests), 1)

    def test_wrong_origin_or_alias_in_response_never_reaches_a_second_host(self):
        self.replies = [Response(201, self.record(shortUrl=TARGET))]
        code, result = self.invoke("create", stdin=TARGET)
        self.assertEqual((code, result["status"]), (2, "uncertain"))
        self.assertEqual(len(self.requests), 1)

    def test_mismatching_redirect_retains_created_alias_and_does_not_repeat_post(self):
        self.replies = [Response(201, self.record()), Response(302, location="https://example.org/")]
        code, result = self.invoke("create", stdin=TARGET)
        self.assertEqual((code, result["status"], result["alias"]), (2, "unverified", "report"))
        self.assertEqual([r[0] for r in self.requests], ["POST", "HEAD"])

    def test_missing_credential_does_not_contact_cloudflare(self):
        with patch("subprocess.run", side_effect=OSError("internal-token")):
            code, result = self.invoke("create", stdin=TARGET)
        self.assertNotEqual(code, 0)
        self.assertEqual(result["status"], "error")
        self.assertEqual(self.requests, [])


if __name__ == "__main__":
    unittest.main()
