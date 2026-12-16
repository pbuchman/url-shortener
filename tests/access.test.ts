import { exports } from "cloudflare:workers";
import { expect, test } from "vitest";

test("denies anonymous API requests inside the Workers runtime", async () => {
  const response = await exports.default.fetch("https://s.example.com/api/links", {
    method: "POST",
    body: JSON.stringify({ url: "https://example.com/doc" }),
  });
  expect(response.status).toBe(403);
});
