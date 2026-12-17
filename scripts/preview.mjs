// Local, isolated development server. Never read an operator configuration.
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawn, execFileSync } from "node:child_process";

const root = mkdtempSync(join(tmpdir(), "links-preview-"));
const file = join(root, "wrangler.jsonc");
const config = JSON.parse(readFileSync("wrangler.example.jsonc", "utf8"));
const port = 8791;
delete config.routes;
config.main = resolve(config.main);
config.d1_databases[0].migrations_dir = resolve("migrations");
config.vars.ADMIN_ORIGIN = "http://127.0.0.1:" + port;
config.access = { dev: { aud: config.vars.ADMIN_ACCESS_AUD, identity: { email: config.vars.ADMIN_EMAIL } } };
writeFileSync(file, JSON.stringify(config), { mode: 0o600 });
const options = ["--config", file, "--local", "--persist-to", join(root, "local")];
const wrangler = resolve("node_modules/.bin/wrangler");
process.env.WRANGLER_SEND_METRICS = "false";
process.on("exit", () => rmSync(root, { force: true, recursive: true }));
execFileSync(wrangler, ["d1", "migrations", "apply", "DB", ...options], { stdio: ["ignore", "inherit", "inherit"] });
const child = spawn(wrangler, ["dev", "--ip", "127.0.0.1", "--port", String(port), ...options], {
  stdio: "inherit",
});
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => child.kill(signal));
child.on("exit", code => process.exit(code ?? 0));
