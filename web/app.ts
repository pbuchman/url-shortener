import type { LinkInfo, Page } from "../src/contract";
import { details, download, el, exact, initIcons, isActive, renderRowStatus, renderStatus, revealButton, row } from "./view";

const search = el<HTMLInputElement>("search");
const sort = el<HTMLSelectElement>("sort");
const rows = el("rows");
const detail = el("detail");
const drawer = el<HTMLDialogElement>("drawer");
const editor = el<HTMLDialogElement>("editor");
const confirm = el<HTMLDialogElement>("confirm");
const keys = el<HTMLDialogElement>("keys");
const form = editor.querySelector("form")!;
const destination = el<HTMLInputElement>("destination");
const alias = el<HTMLInputElement>("alias");
const ttl = el<HTMLSelectElement>("ttl");
const date = el<HTMLInputElement>("date");
const mobile = matchMedia("(max-width: 850px)");
const filters = document.querySelectorAll<HTMLButtonElement>("[data-filter]");
const empty = el("empty");
const more = el<HTMLButtonElement>("more");
const url = (link: LinkInfo) => "/api/links/" + link.alias;
let links: LinkInfo[] = [];
let selected: LinkInfo | undefined;
let editing: LinkInfo | undefined;
let filter = "all";
let next: number | null = null;
let locked = false;
let saving = false;
let loadId = 0;
let selectionId = 0;
let disclosureId = 0;
let disclosure: AbortController | undefined;
let watch = 0;
let expiryTimer = 0;
const expiryRetryMs = 30_000;
const expiryChecks = new Map<string, { deadline: number; refreshAfter: number }>();
let toastTimer = 0;
let searchTimer = 0;

function toast(message: string) {
  const notice = el("notice");
  clearTimeout(toastTimer);
  (drawer.open ? drawer : document.body).append(notice);
  notice.textContent = message;
  toastTimer = window.setTimeout(() => { notice.textContent = ""; }, 3200);
}
function conceal() {
  disclosureId++;
  disclosure?.abort();
  disclosure = undefined;
  clearTimeout(watch);
  el("full").replaceChildren();
  el("disclosure").hidden = true;
  revealButton(false);
}
function lock() {
  if (locked) return;
  locked = true;
  loadId++;
  clearTimeout(expiryTimer);
  expiryChecks.clear();
  clearTimeout(searchTimer);
  conceal();
  form.reset();
  for (const dialog of [editor, confirm, keys, drawer]) dialog.close();
  selected = editing = undefined;
  links = [];
  rows.replaceChildren();
  detail.replaceChildren();
  const heading = document.createElement("h1");
  heading.textContent = "Session expired";
  const retry = document.createElement("button");
  retry.className = "primary";
  retry.textContent = "Sign in again";
  retry.onclick = () => location.reload();
  const main = document.querySelector("main")!;
  main.classList.add("title");
  main.replaceChildren(heading, retry);
  for (const dialog of [editor, confirm, keys, drawer]) dialog.replaceChildren();
  el("help").hidden = true;
  retry.focus();
}
class RequestError extends Error {
  constructor(readonly status: number) { super(); }
}
async function request<T>(path: string, method = "GET", data?: object, signal?: AbortSignal): Promise<T> {
  const timeout = AbortSignal.timeout(15_000);
  const r = await fetch(path, {
    method, redirect: "manual", credentials: "same-origin", cache: "no-store",
    headers: { "X-Links-Admin": "1", "X-Requested-With": "XMLHttpRequest", "Content-Type": "application/json" },
    body: data ? JSON.stringify(data) : null, signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
  });
  if (r.type === "opaqueredirect" || r.status === 401 || r.status === 403 ||
      (r.ok && !r.headers.get("content-type")?.includes("application/json"))) {
    lock();
    throw new RequestError(401);
  }
  if (!r.ok) throw new RequestError(r.status);
  return r.json() as Promise<T>;
}
function emptyState(title: string, message: string, action: string, run: () => void) {
  empty.hidden = false;
  empty.querySelector("h2")!.textContent = title;
  empty.querySelector("p")!.textContent = message;
  const button = empty.querySelector("button")!;
  button.hidden = !action;
  button.textContent = action;
  button.onclick = run;
}
function reset() {
  search.value = "";
  sort.value = "newest";
  setFilter("all");
}
function setFilter(value: string) {
  filter = value;
  for (const button of filters) button.setAttribute("aria-pressed", String(button.dataset.filter === filter));
}
function select(link?: LinkInfo, fromUser = false) {
  if (fromUser) selectionId++;
  conceal();
  selected = link;
  for (const item of rows.querySelectorAll<HTMLElement>(".row")) {
    const current = item.dataset.alias === link?.alias;
    item.classList.toggle("current", current);
    item.querySelector(".name")!.setAttribute("aria-current", String(current));
  }
  details(link);
}
function showDetails() {
  if (!selected || locked) return;
  if (mobile.matches && !drawer.open) {
    drawer.append(detail);
    drawer.showModal();
  }
  detail.focus();
}
const expiryOf = (link: LinkInfo) =>
  link.status === "active" && link.expiresAt ? Date.parse(link.expiresAt) : Infinity;
const canRefreshExpiry = () => !searchTimer && rows.getAttribute("aria-busy") !== "true";

function scheduleExpiry() {
  clearTimeout(expiryTimer);
  if (locked) return;
  const now = Date.now();
  const canRefresh = canRefreshExpiry();
  let due = Infinity;
  for (const link of links) {
    const deadline = expiryOf(link);
    const check = expiryChecks.get(link.alias);
    // A pending list read doesn't delay local hiding or a future deadline.
    const wake = deadline <= now && check?.deadline === deadline
      ? (canRefresh ? check.refreshAfter : Infinity) : deadline;
    due = Math.min(due, wake);
  }
  if (Number.isFinite(due)) expiryTimer = window.setTimeout(verifyExpiry, Math.max(0, Math.min(60_000, due - now)));
}
function verifyExpiry() {
  if (locked) return;
  const now = Date.now();
  const canRefresh = canRefreshExpiry();
  let refresh = false;
  links.forEach((link, index) => {
    const deadline = expiryOf(link);
    if (deadline > now) {
      renderStatus(rows.children[index]!.querySelector<HTMLElement>(".state")!, link);
      if (link === selected) renderStatus(el("state"), link);
      return;
    }
    let check = expiryChecks.get(link.alias);
    if (check?.deadline !== deadline) {
      check = { deadline, refreshAfter: now };
      expiryChecks.set(link.alias, check);
      renderRowStatus(rows.children[index] as HTMLElement, link);
      if (link === selected) {
        conceal();
        details(link);
      }
      if (!saving && editing?.alias === link.alias) {
        if (editor.open) editor.close();
        if (confirm.open) confirm.close();
      }
    }
    if (canRefresh && check.refreshAfter <= now) {
      check.refreshAfter = now + expiryRetryMs;
      refresh = true;
    }
  });
  if (refresh) void load();
  scheduleExpiry();
}
async function load(append = false, focusAlias = selected?.alias) {
  if (locked) return;
  clearTimeout(searchTimer);
  searchTimer = 0;
  const id = ++loadId;
  const selectionAtStart = selectionId;
  const preferred = () => selectionId === selectionAtStart ? focusAlias : selected?.alias;
  conceal();
  rows.setAttribute("aria-busy", "true");
  more.disabled = true;
  const params = new URLSearchParams({ filter, sort: sort.value, offset: String(append ? next : 0) });
  const q = search.value.trim();
  // Never send a pasted destination (especially a signature) in a query.
  if (q) params.set("q", /[/?#@]/.test(q) ? "!" : q);
  try {
    const page = await request<Page>("/api/links?" + params);
    if (id !== loadId) return;
    const items = append ? [...links, ...page.links] : page.links;
    let offset = page.nextOffset;
    // After an edit, reconcile the pages the owner has already loaded. A
    // refresh of only the first page would select a different alias.
    while (!append && preferred() && items.length < links.length && offset !== null) {
      params.set("offset", String(offset));
      const extra = await request<Page>("/api/links?" + params);
      if (id !== loadId) return;
      items.push(...extra.links);
      offset = extra.nextOffset;
    }
    const merged = [...new Map(items.map(item => [item.alias, item])).values()];
    if (append) {
      // Keep existing controls (and the drawer's focus return target) mounted.
      merged.forEach((item, index) => {
        if (index >= links.length) rows.append(row(item));
        else if (links[index] !== item) rows.children[index]!.replaceWith(row(item));
      });
    } else {
      rows.replaceChildren(...merged.map(row));
    }
    links = merged;
    const deadlines = new Map(links.map(item => [item.alias, expiryOf(item)]));
    for (const [alias, check] of expiryChecks) {
      if (deadlines.get(alias) !== check.deadline) expiryChecks.delete(alias);
    }
    next = offset;
    empty.hidden = true;
    if (!links.length) {
      if (q || filter !== "all") emptyState("No results", "Try a different search or filter.", "Clear filters", () => { reset(); void load(); });
      else emptyState("No links yet", "Create your first short link.", "Add link", () => openEditor());
    }
    const preferredAlias = preferred();
    const match = links.find(item => item.alias === preferredAlias);
    if (drawer.open && !match) drawer.close();
    select(match ?? links[0]);
    more.hidden = next === null;
  } catch {
    if (id !== loadId || locked) return;
    if (!append) {
      links = [];
      expiryChecks.clear();
      rows.replaceChildren();
      select();
      drawer.close();
    }
    more.hidden = true;
    emptyState("Couldn’t load links", "Check your connection and try again.", "Try again", () => void load(append));
  } finally {
    if (id === loadId) {
      rows.setAttribute("aria-busy", "false");
      more.disabled = false;
      scheduleExpiry();
    }
  }
}

async function reveal() {
  const link = selected;
  if (disclosure || !el("disclosure").hidden) return conceal();
  if (!link || !isActive(link)) return void load();
  const id = ++disclosureId;
  disclosure = new AbortController();
  const { signal } = disclosure;
  revealButton(false, true);
  try {
    const result = await request<{url: string}>(url(link) + "/reveal", "POST", undefined, signal);
    if (locked || id !== disclosureId || link !== selected || document.hidden || !isActive(link)) return;
    // The URL exists only in this text node. It never enters list state, an
    // attribute, a hyperlink, a clipboard operation or the page address.
    el("full").textContent = result.url;
    el("disclosure").hidden = false;
    revealButton(true);
    watch = window.setTimeout(() => void checkVisible(link, id), 15_000);
  } catch (e) {
    if (locked || id !== disclosureId) return;
    conceal();
    if (e instanceof RequestError && (e.status === 410 || e.status === 404)) void load();
    toast("Couldn’t show the URL. Check the link status.");
  }
}
async function checkVisible(link: LinkInfo, id: number) {
  if (locked || disclosureId !== id) return;
  try {
    const current = await request<LinkInfo>(url(link));
    if (id !== disclosureId) return;
    if (!isActive(current) || current.expiresAt !== link.expiresAt) return void load();
    watch = window.setTimeout(() => void checkVisible(link, id), 15_000);
  } catch {
    if (id === disclosureId && !locked) {
      conceal();
      toast("URL hidden because we couldn’t verify access.");
    }
  }
}
async function copy(link: LinkInfo) {
  if (!isActive(link)) return toast("This link is inactive.");
  try {
    await navigator.clipboard.writeText(link.shortUrl);
    toast("Short link copied.");
  } catch {
    toast("Couldn’t copy the link. Select the short URL in the details to copy it manually.");
  }
}

function localTime(value: number) {
  const instant = new Date(value);
  return new Date(value - instant.getTimezoneOffset() * 60000).toISOString().slice(0, 19);
}
function customTime() {
  date.required = ttl.value === "custom";
  el("custom").hidden = !date.required;
}
function openEditor(link?: LinkInfo) {
  if (locked || saving || (link && !isActive(link))) return;
  conceal();
  editing = link;
  form.reset();
  editor.querySelector("[role=alert]")!.textContent = "";
  el("edit-title").textContent = link ? "Change expiry" : "New link";
  el("new-fields").hidden = !!link;
  destination.disabled = alias.disabled = !!link;
  el("edited").hidden = !link;
  el("edited").textContent = link?.shortUrl ?? "";
  form.querySelector("button[type=submit]")!.textContent = link ? "Save expiry" : "Create link";
  const cap = link?.maxExpiresAt ? Date.parse(link.maxExpiresAt) : Infinity;
  for (const option of ttl.options) {
    option.disabled = option.value === "permanent" ? Number.isFinite(cap) :
      option.value !== "custom" && Date.now() + Number(option.value) * 1000 > cap;
  }
  date.min = localTime(Date.now() + 1000);
  date.max = Number.isFinite(cap) ? localTime(cap) : "9999-12-31T23:59:59";
  if (link?.expiresAt) date.value = localTime(Date.parse(link.expiresAt));
  ttl.value = link ? (link.expiresAt ? "custom" : "permanent") : "2592000";
  el("limit").textContent = link?.maxExpiresAt
    ? (link.canExtend ? "Latest possible expiry is " : "You can only shorten this link’s lifetime. It expires on ") + exact(link.maxExpiresAt)
    : link ? "" : "Extending the link won’t extend access to the original file.";
  customTime();
  editor.showModal();
  (link ? ttl : destination).focus();
}
function lifetime() {
  if (ttl.value === "custom") {
    const time = new Date(date.value);
    if (!Number.isFinite(time.getTime()) || time.getTime() <= Date.now() ||
        localTime(time.getTime()).slice(0, date.value.length) !== date.value) throw new RequestError(400);
    return { expiresAt: time.toISOString() };
  }
  return ttl.value === "permanent" ? { permanent: true } : { ttlSeconds: Number(ttl.value) };
}
async function save(operation: "create" | "edit" | "revoke") {
  if (saving || locked) return;
  const modal = operation === "revoke" ? confirm : editor;
  if (operation !== "create" && (!editing || !isActive(editing))) {
    modal.close();
    return;
  }
  const error = modal.querySelector("[role=alert]")!;
  error.textContent = "";
  saving = true;
  for (const node of modal.querySelectorAll("button")) node.disabled = true;
  try {
    let result: LinkInfo;
    if (operation === "create") {
      const slug = alias.value;
      result = await request<LinkInfo>("/api/links", "POST", {
        url: destination.value, ...(slug ? { alias: slug } : {}), ...lifetime(),
      });
    } else {
      if (!editing) return;
      result = operation === "edit" ?
        await request<LinkInfo>(url(editing), "PATCH", { previousExpiresAt: editing.expiresAt, ...lifetime() }) :
        await request<LinkInfo>(url(editing), "DELETE");
    }
    if (locked) return;
    modal.close();
    if (operation === "create") {
      reset();
      links = [];
    }
    await load(false, result.alias);
    if (locked) return;
    if (operation === "create" && mobile.matches && selected?.alias === result.alias) showDetails();
    toast(operation === "create" ? "Link created." : operation === "edit" ? "Expiry updated." : "Link revoked.");
  } catch (e) {
    if (locked) return;
    const status = e instanceof RequestError ? e.status : 0;
    if (status === 409 && operation === "create") {
      error.textContent = "This alias is already reserved. Choose another.";
      alias.focus();
    } else if (status === 409 || status === 410 || status === 404) {
      modal.close();
      await load();
      toast("This link has changed. Check its current details.");
    } else if (status === 400) {
      error.textContent = operation === "create" ? "Check the HTTPS URL, alias and expiry." : "Choose a valid date within the destination’s lifetime.";
    } else {
      error.textContent = "Couldn’t confirm the change. Check the list before trying again.";
    }
  } finally {
    saving = false;
    if (modal.open && editing && !isActive(editing)) modal.close();
    for (const node of modal.querySelectorAll("button")) node.disabled = false;
  }
}

initIcons();
for (const button of filters) button.onclick = () => { setFilter(button.dataset.filter!); void load(false, ""); };
sort.onchange = () => void load(false, "");
search.oninput = () => {
  conceal();
  loadId++;
  clearTimeout(searchTimer);
  searchTimer = window.setTimeout(() => void load(false, ""), 180);
};
more.onclick = () => void load(true);
rows.onclick = e => {
  const target = e.target as HTMLElement;
  const item = target.closest<HTMLElement>(".row");
  const link = links.find(link => link.alias === item?.dataset.alias);
  if (!link) return;
  select(link, true);
  if (target.closest(".copy")) void copy(link);
  else if (mobile.matches || e.detail === 0) showDetails();
};
el("copy").onclick = () => { if (selected) void copy(selected); };
el("reveal").onclick = () => void reveal();
el("download").onclick = () => { if (selected && isActive(selected)) download(selected); };
el("create").onclick = () => openEditor();
el("edit").onclick = () => { if (selected) openEditor(selected); };
el("revoke").onclick = () => {
  if (!selected || !isActive(selected)) return;
  conceal();
  editing = selected;
  el("removing").textContent = selected.shortUrl;
  confirm.querySelector("[role=alert]")!.textContent = "";
  confirm.showModal();
};
el("remove").onclick = () => void save("revoke");
ttl.onchange = customTime;
form.onsubmit = e => { e.preventDefault(); void save(editing ? "edit" : "create"); };
el("help").onclick = () => { conceal(); keys.showModal(); };
el("logout").onclick = () => lock();
for (const button of document.querySelectorAll<HTMLButtonElement>("[data-close]")) {
  button.onclick = () => button.closest("dialog")!.close();
}
for (const modal of [editor, confirm]) {
  modal.oncancel = e => { if (saving) e.preventDefault(); };
  modal.onclose = () => { form.reset(); editing = undefined; };
}
drawer.onclose = () => {
  if (locked) return;
  conceal();
  document.querySelector(".split")!.append(detail);
};
mobile.onchange = () => { if (!locked) { conceal(); drawer.close(); } };
document.addEventListener("visibilitychange", () => {
  if (!locked && document.hidden) conceal();
});
window.addEventListener("pagehide", () => { if (!locked) { conceal(); form.reset(); } });
window.addEventListener("pageshow", e => { if (e.persisted) location.reload(); });

document.addEventListener("keydown", e => {
  if (locked || editor.open || confirm.open || keys.open || e.isComposing || e.defaultPrevented) return;
  const key = e.key.toLowerCase();
  if ((e.ctrlKey || e.metaKey) && key === "k") {
    e.preventDefault();
    drawer.close();
    conceal();
    search.focus();
    search.select();
    return;
  }
  if (e.ctrlKey || e.metaKey || e.altKey || !(e.target instanceof HTMLElement)) return;
  if (e.target.closest("select,textarea,[contenteditable=true]")) return;
  if (key === "escape" && e.target === search) {
    e.preventDefault();
    search.blur();
    return;
  }
  if (drawer.open && key === "escape") return;
  if (links.length && (key === "arrowup" || key === "arrowdown")) {
    e.preventDefault();
    const i = selected ? links.indexOf(selected) : 0;
    select(links[(i + (key === "arrowdown" ? 1 : -1) + links.length) % links.length], true);
    if (!drawer.open) {
      const current = rows.querySelector<HTMLElement>(".current .name")!;
      if (e.target !== search) current.focus({ preventScroll: true });
      current.scrollIntoView({ block: "nearest" });
    }
    return;
  }
  if (key === "enter" && !e.target.closest("button,a")) {
    e.preventDefault();
    showDetails();
    return;
  }
  if (e.target.closest("input")) return;
  if (key === "c" && selected) { e.preventDefault(); void copy(selected); }
  if (key === "n") { e.preventDefault(); openEditor(); }
  if (key === "?") { e.preventDefault(); conceal(); keys.showModal(); }
});
void load();
