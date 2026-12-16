import { describe, expect, test } from "vitest";
import { expiry, InvalidData } from "../src/expiry";

const now = 1767225600; // 2026-01-01T00:00:00Z
const page = new URL("https://example.com/doc");
const signed = (params: string) =>
  new URL("https://storage.example.com/doc?x-goog-signature=" + "a1".repeat(256) + "&" + params);

describe("expiry in UTC seconds", () => {
  test("ordinary targets default to 30 days", () => {
    expect(expiry(page, {}, now)).toBe(1769817600);
  });

  test("A10 only an explicit permanent request removes the ordinary deadline", () => {
    expect(expiry(page, { permanent: true }, now)).toBeNull();
  });

  test.each([
    [{ ttlSeconds: 60 }, 1767225660],
    [{ expiresAt: "2026-01-01T00:01:00Z" }, 1767225660],
    [{ expiresAt: "2026-01-01T01:01:00.999999+01:00" }, 1767225660],
  ] as const)("resolves %j", (params, expected) => {
    expect(expiry(page, params, now)).toBe(expected);
  });

  test.each([
    { ttlSeconds: 0 }, { ttlSeconds: -2 }, { ttlSeconds: 0.1 },
    { ttlSeconds: "60" }, { ttlSeconds: null }, { ttlSeconds: 1e15 },
    { permanent: false }, { permanent: "true" }, { expiresAt: 1767225660 },
    { expiresAt: "2026-01-01T00:00:00Z" }, { expiresAt: "2026-02-29T00:00:00Z" },
    { expiresAt: "2026-01-02T00:00:00" }, { expiresAt: "2026-01-01T24:00:00Z" },
    { ttlSeconds: 60, permanent: true },
    { permanent: true, expiresAt: "2026-01-01T00:01:00Z" },
    { ttlSeconds: 60, expiresAt: "2026-01-01T00:01:00Z" },
  ])("rejects ambiguous, expired or invalid %j", (params) => {
    expect(() => expiry(page, params, now)).toThrow(InvalidData);
  });
});

describe("GCS V4 date and validity", () => {
  test.each(["", "&X-Goog-Signature=", "&X-Goog-Signature=not-a-signature"])(
    "does not accept an ambiguous Google signing window without a signature marker: %s", suffix => {
      const url = new URL("https://storage.example.com/doc?x-goog-date=20260101T000000Z&x-goog-expires=60" + suffix);
      expect(() => expiry(url, {}, now)).toThrow(InvalidData);
    },
  );

  test.each([
    "X-Goog-Date=20260101T000000Z&X-Goog-Expires=120",
    "x-goog-date=20260101T000000Z&x-goog-expires=120",
    "X-Goog-Date=20251231T235900Z&x-goog-expires=180",
  ])("A09 caps explicit deadlines at source expiry: %s", (query) => {
    const source = signed(query);
    expect(expiry(source, {}, now)).toBe(1767225720);
    expect(expiry(source, { permanent: true }, now)).toBe(1767225720);
    expect(expiry(source, { ttlSeconds: 9999 }, now)).toBe(1767225720);
    expect(expiry(source, { expiresAt: "2026-01-01T00:00:10Z" }, now)).toBe(1767225610);
  });

  test.each([
    "", "X-Goog-Expires=60", "X-Goog-Date=20260101T000000Z",
    "X-Goog-Date=20260101T000000Z&x-goog-date=20260101T000000Z&x-goog-expires=1",
    "X-Goog-Date=20260101T000000Z&x-goog-expires=1&X-Goog-Expires=2",
    "X-Goog-Date=20260230T000000Z&X-Goog-Expires=1",
    "X-Goog-Date=20260101T000000Z&X-Goog-Expires=604801",
    "X-Goog-Date=20260101T000000Z&X-Goog-Expires=0",
    "X-Goog-Date=20260101T000000Z&X-Goog-Expires=1e2",
    "X-Goog-Date=20251231T235900Z&X-Goog-Expires=60",
    "X-Goog-Date=20260101T000000&X-Goog-Expires=60",
    "X-Goog-Date=20260101T001501Z&X-Goog-Expires=120",
  ])("rejects unusable or ambiguous signature dates: %s", (query) => {
    expect(() => expiry(signed(query), { permanent: true }, now)).toThrow(InvalidData);
  });
});
