import {
  createElement, Ban, Clock3, Cloud, CodeXml, Copy, Download, Eye, EyeOff, FileText,
  Folder, Globe, Image, Keyboard, Link2, LogOut, MapPin, Palette, Plus, Presentation,
  Search, UserRound, X,
} from "lucide";
import qrcode from "qrcode-generator";
import type { LinkInfo } from "../src/contract";

const icons = {
  keyboard: Keyboard, user: UserRound, logout: LogOut, plus: Plus, search: Search,
  copy: Copy, download: Download, clock: Clock3, ban: Ban, close: X,
};
export const el = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const icon = (shape: typeof Link2) => createElement(shape, { "aria-hidden": "true", focusable: "false" });
export function initIcons() {
  for (const node of document.querySelectorAll<HTMLElement>("[data-icon]")) {
    node.prepend(icon(icons[node.dataset.icon as keyof typeof icons]));
  }
  if (!/Mac|iPhone|iPad/.test(navigator.platform)) el("shortcut").textContent = "Ctrl K";
}
export function revealButton(shown: boolean, pending = false) {
  const button = el("reveal");
  button.setAttribute("aria-expanded", String(shown));
  button.replaceChildren(icon(shown || pending ? EyeOff : Eye), shown ? "Hide" : pending ? "Cancel" : "Show full URL");
}
function badge(targetHost: string | null) {
  const host = targetHost ?? "";
  const style = [
    [/map|geo/, MapPin, "blue"], [/docs?|notes?/, FileText, "orange"],
    [/figma|design/, Palette, "purple"], [/github|code/, CodeXml, "green"],
    [/photos?|foto|image/, Image, "pink"], [/slides?|video/, Presentation, "gold"],
    [/drive|share/, Folder, "blue"], [/storage|cloud/, Cloud, "purple"],
  ] as const;
  const found = style.find(([pattern]) => pattern.test(host));
  const result = document.createElement("span");
  result.className = "badge " + (found?.[2] ?? (host ? "green" : "blue"));
  result.append(icon(found?.[1] ?? (host ? Globe : Link2)));
  return result;
}

const relative = new Intl.RelativeTimeFormat("en", { style: "short" });
const dates = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeStyle: "medium" });
export const exact = (date: string | null) => date ? dates.format(new Date(date)) : "Never";
export function isActive(link: LinkInfo) {
  return link.status === "active" && (!link.expiresAt || Date.parse(link.expiresAt) > Date.now());
}
export function renderStatus(node: HTMLElement, link: LinkInfo) {
  const seconds = link.expiresAt ? Math.ceil((Date.parse(link.expiresAt) - Date.now()) / 1000) : Infinity;
  const revoked = link.status === "revoked";
  const expired = !isActive(link);
  node.className = "state " + (revoked ? "revoked" : expired ? "expired" : seconds <= 86400 ? "expiring" : "active");
  node.textContent = revoked ? "Revoked" : expired ? "Expired" : !link.expiresAt ? "No expiry"
    : seconds < 60 ? relative.format(seconds, "second")
    : seconds < 3600 ? relative.format(Math.ceil(seconds / 60), "minute")
    : seconds < 172800 ? relative.format(Math.ceil(seconds / 3600), "hour")
    : relative.format(Math.ceil(seconds / 86400), "day");
  node.title = exact(link.revokedAt ?? link.expiresAt);
}
export function renderRowStatus(item: HTMLElement, link: LinkInfo) {
  renderStatus(item.querySelector<HTMLElement>(".state")!, link);
  const copy = item.querySelector(".copy");
  if (copy && !isActive(link)) {
    const name = item.querySelector<HTMLButtonElement>(".name")!;
    name.querySelector("small")!.textContent = "Destination unavailable";
    name.querySelector(".badge")!.replaceWith(badge(null));
    if (document.activeElement === copy) name.focus({ preventScroll: true });
    copy.remove();
  }
}
export function row(link: LinkInfo) {
  const active = isActive(link);
  const hostName = active ? link.targetHost : null;
  const item = document.createElement("div");
  item.className = "row";
  item.dataset.alias = link.alias;
  const name = document.createElement("button");
  name.className = "name";
  name.setAttribute("aria-label", "Details for " + link.alias);
  const label = document.createElement("span");
  label.className = "label";
  const alias = document.createElement("strong");
  alias.textContent = link.alias;
  alias.title = link.alias;
  const host = document.createElement("small");
  host.textContent = hostName ?? "Destination unavailable";
  label.append(alias, host);
  name.append(badge(hostName), label);
  const state = document.createElement("span");
  renderStatus(state, link);
  item.append(name, state);
  if (active) {
    const copy = document.createElement("button");
    copy.className = "icon copy";
    copy.title = "Copy link";
    copy.setAttribute("aria-label", "Copy link: " + link.alias);
    copy.append(icon(Copy));
    item.append(copy);
  }
  return item;
}

// A four-module quiet zone and integral SVG edges keep the exported QR scannable.
function qr(url: string) {
  const matrix = qrcode(0, "M");
  matrix.addData(url);
  matrix.make();
  const size = matrix.getModuleCount();
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 " + (size + 8) + " " + (size + 8));
  svg.setAttribute("width", "512");
  svg.setAttribute("height", "512");
  svg.setAttribute("shape-rendering", "crispEdges");
  const white = document.createElementNS(ns, "rect");
  white.setAttribute("width", "100%");
  white.setAttribute("height", "100%");
  white.setAttribute("fill", "white");
  const path = document.createElementNS(ns, "path");
  let d = "";
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (matrix.isDark(y, x)) d += "M" + (x + 4) + " " + (y + 4) + "h1v1h-1z";
    }
  }
  path.setAttribute("d", d);
  path.setAttribute("fill", "black");
  svg.append(white, path);
  return svg;
}
export function download(link: LinkInfo) {
  const blob = new Blob([new XMLSerializer().serializeToString(qr(link.shortUrl))], { type: "image/svg+xml" });
  const a = document.createElement("a");
  a.download = link.alias + ".svg";
  a.href = URL.createObjectURL(blob);
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1500);
}
export function details(link: LinkInfo | undefined) {
  el("detail").hidden = !link;
  if (!link) return;
  const active = isActive(link);
  el("badge").replaceChildren(badge(active ? link.targetHost : null));
  el("selected").textContent = link.alias;
  renderStatus(el("state"), link);
  el("short").textContent = link.shortUrl.replace(/^https:\/\//, "");
  el("host").textContent = active ? link.targetHost : "Unavailable";
  el("created").textContent = exact(link.createdAt);
  el("expires").textContent = exact(link.expiresAt);
  el("revoked").textContent = link.revokedAt ? exact(link.revokedAt) : "";
  el("withdrawn").hidden = !link.revokedAt;
  for (const id of ["actions", "reveal", "copy", "qzone"]) el(id).hidden = !active;
  el("qr").replaceChildren(...active ? [qr(link.shortUrl)] : []);
}
