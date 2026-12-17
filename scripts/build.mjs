// Bundle files as Worker modules; Static Assets would hide ctx.access.
import { build } from "esbuild";
import { mkdir, readFile, writeFile } from "node:fs/promises";
const { outputFiles } = await build({
  entryPoints: ["web/app.ts"], bundle: true, minify: true, write: false,
  target: "es2022", platform: "browser", format: "esm", legalComments: "none",
});
const text = path => readFile(path, "utf8");
const manrope = "node_modules/@fontsource-variable/manrope/";
const font = subset => readFile(manrope + "files/manrope-" + subset + "-wght-normal.woff2", "base64");
const licenses = [
  "Manrope", await text(manrope + "LICENSE"), "Lucide", await text("node_modules/lucide/LICENSE"),
  await text("web/qr-license.txt"),
].join("\n\n");
const files = {
  "/": ["text/html; charset=utf-8", await text("web/index.html")],
  "/favicon.svg": ["image/svg+xml", await text("web/favicon.svg")],
  "/favicon.ico": ["image/x-icon", await readFile("web/favicon.ico", "base64")],
  "/app.js": ["text/javascript; charset=utf-8", outputFiles[0].text],
  "/app.css": ["text/css; charset=utf-8", await text("web/app.css")],
  "/manrope.woff2": ["font/woff2", await font("latin")],
  "/manrope-ext.woff2": ["font/woff2", await font("latin-ext")],
  "/licenses.txt": ["text/plain; charset=utf-8", licenses],
};
await mkdir("dist", { recursive: true });
await writeFile("dist/assets.ts",
  "export const files: Record<string, [string, string]> = " + JSON.stringify(files) + ";\n");
