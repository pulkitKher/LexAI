// [code, name in its own script, Google Font, still needs checking]. Everything except
// English is machine translated; set the last value to false once a fluent speaker
// has checked a language.
const LANGUAGES = [
  ["en", "English", null, false],
  ["hi", "हिन्दी", "Anek Devanagari", true],
  ["bn", "বাংলা", "Anek Bangla", true],
  ["mr", "मराठी", "Anek Devanagari", true],
  ["te", "తెలుగు", "Anek Telugu", true],
  ["ta", "தமிழ்", "Anek Tamil", true],
  ["gu", "ગુજરાતી", "Anek Gujarati", true],
  ["kn", "ಕನ್ನಡ", "Anek Kannada", true],
  ["ml", "മലയാളം", "Anek Malayalam", true],
  ["pa", "ਪੰਜਾਬੀ", "Anek Gurmukhi", true],
  ["or", "ଓଡ଼ିଆ", "Anek Odia", true],
];
const CODES = LANGUAGES.map(([code]) => code);
const LEVELS = ["high", "medium", "low"];
const MAX_BYTES = 4 * 1024 * 1024;
const MAX_DOCS = 10;
const MAX_CHAT_DOCS = 5; // these two match the server's limits
const MAX_CHAT_CHARS = 300_000;
const STORE = "lexai-session";

const $ = (id) => document.getElementById(id);
let strings = {};
let lang = "en"; // language of the interface

// Everything the reader has done in this tab. Saved to sessionStorage.
let state = {
  docs: [],     // { id, name, status: "waiting" | "reading" | "ready" | "failed", error,
                //   text, truncated, base, results: { [language]: analysis } }
  current: null, // id of the document on screen
  read: [],     // reading languages, one tab each
  view: null,   // the tab on screen
  report: [],   // languages ticked for the PDF report
  chat: [],     // { role, text, docs: [names] }
  chatDocs: [], // ids ticked in the chat
};
let filter = "all";
let chatBusy = false;
const files = new Map();   // id -> function returning the File; files are never saved
const queue = [];          // ids waiting to be read, one at a time
let running = null;        // { id, controller } of the document being read
const pending = new Map(); // "id:language" -> translation in progress
const failures = new Map(); // "id:language" -> last translation error

const t = (key, values = {}) =>
  (strings[key] ?? key).replace(/\{(\w+)\}/g, (all, name) => values[name] ?? all);
const nameOf = (code) => LANGUAGES.find(([c]) => c === code)[1];
const byId = (id) => state.docs.find((d) => d.id === id);
const ready = () => state.docs.filter((d) => d.status === "ready");
const currentDoc = () => byId(state.current);
const newId = () => crypto.randomUUID?.() ?? `${Date.now()}-${Math.random()}`;

// Builds elements with text nodes only, so document text can never run as HTML.
function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === false || value == null) continue;
    if (key.startsWith("on")) node.addEventListener(key.slice(2), value);
    else node.setAttribute(key, value === true ? "" : value);
  }
  node.append(...children);
  return node;
}

function remember(key, value) {
  try { localStorage.setItem(key, value); } catch {}
}
function recall(key) {
  try { return localStorage.getItem(key); } catch { return null; }
}

// Only finished documents are kept: a file still being read cannot survive a reload.
function save() {
  const kept = ready().map(({ id, name, status, text, truncated, base, results }) =>
    ({ id, name, status, text, truncated, base, results }));
  const data = { ...state, docs: kept };
  try {
    if (kept.length) sessionStorage.setItem(STORE, JSON.stringify(data));
    else sessionStorage.removeItem(STORE);
  } catch {
    // Storage is full (very long documents). The tab still works until it is closed.
  }
}

function restore() {
  try {
    sessionStorage.removeItem("lexai-document"); // left over from the previous version
    const saved = JSON.parse(sessionStorage.getItem(STORE));
    if (!saved?.docs?.length) return;
    const known = (list) => (Array.isArray(list) ? list.filter((c) => CODES.includes(c)) : []);
    state = {
      ...state, ...saved,
      read: known(saved.read), report: known(saved.report),
      chat: Array.isArray(saved.chat) ? saved.chat : [],
    };
    state.chatDocs = (state.chatDocs ?? []).filter(byId);
    if (!byId(state.current)) state.current = state.docs[0].id;
    if (!state.read.length) state.read = [state.docs[0].base];
    if (!state.read.includes(state.view)) state.view = state.read[0];
  } catch {}
}

/* ---------- Talking to the server ---------- */

class ApiError extends Error {
  constructor(code) { super(code); this.code = code; }
}

async function api(path, options) {
  let response;
  try {
    response = await fetch(`/api/${path}`, { method: "POST", ...options });
  } catch (e) {
    if (e.name === "AbortError") throw e;
    throw new ApiError("network");
  }
  if (!response.ok) {
    const { code } = await response.json().catch(() => ({}));
    if (code && strings[`err_${code}`]) throw new ApiError(code);
    throw new ApiError(response.status === 413 ? "too_large" : response.status === 429 ? "rate_limited" : "failed");
  }
  return response;
}
const postJson = (path, body) =>
  api(path, { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

const message = (error) =>
  t(`err_${error instanceof ApiError ? error.code : "failed"}`);

function showError(node, error, text) {
  node.hidden = !error && !text;
  node.textContent = text ?? (error ? message(error) : "");
  if (error && !(error instanceof ApiError)) console.error(error);
}

/* ---------- Fonts, language and theme ---------- */

// Each script needs its own font. Every language on screen gets one, the
// interface language first, so tabs and chat answers in other scripts look right.
const fonts = new Set();
function useFonts() {
  const wanted = [lang, ...state.read]
    .map((code) => LANGUAGES.find(([c]) => c === code)[2])
    .filter(Boolean);
  for (const font of wanted) {
    if (fonts.has(font)) continue;
    fonts.add(font);
    document.head.append(el("link", {
      rel: "stylesheet",
      href: `https://fonts.googleapis.com/css2?family=${font.replace(" ", "+")}:wght@400;500;600;700&display=swap`,
    }));
  }
  const list = [...new Set(wanted)].map((f) => `"${f}"`).join(", ");
  document.documentElement.style.setProperty("--script", list || '"Anek Latin"');
}

async function setLanguage(code) {
  const [, , , beta] = LANGUAGES.find(([c]) => c === code);
  let next;
  try {
    const response = await fetch(`/i18n/${code}.json`);
    if (!response.ok) throw new Error(`Language file: ${response.status}`);
    next = await response.json();
  } catch (e) {
    console.error(e);
    $("language").value = lang;
    return;
  }
  if ($("language").value !== code) return; // the reader has already picked another
  strings = next;
  lang = code;
  useFonts();
  remember("lexai-language", code);
  document.documentElement.lang = code;
  for (const node of document.querySelectorAll("[data-i18n]")) node.textContent = t(node.dataset.i18n);
  document.title = `LexAI: ${t("hero_title")}`;
  $("beta").hidden = !beta;
  for (const [id, key] of [["chat-close", "chat_close"], ["send", "chat_send"], ["panel-close", "panel_close"]]) {
    $(id).setAttribute("aria-label", t(key));
  }
  $("tabs").setAttribute("aria-label", t("lang_tabs"));
  $("question").placeholder = t("chat_placeholder");
  labelTheme();
  for (const id of ["error", "result-error", "panel-error", "report-error"]) showError($(id), null);
  renderAll();
}

const isDark = () =>
  (document.documentElement.dataset.theme ??
    (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light")) === "dark";

function labelTheme() {
  $("theme").setAttribute("aria-label", t(isDark() ? "theme_to_light" : "theme_to_dark"));
  $("theme").querySelector("use").setAttribute("href", isDark() ? "#i-sun" : "#i-moon");
}

/* ---------- Choosing languages ---------- */

// A grid of language checkboxes. onChange gets the new list, in the order ticked.
function languageChecks(box, chosen, onChange, prefix) {
  box.replaceChildren(...LANGUAGES.map(([code, name, , beta]) => {
    const input = el("input", {
      type: "checkbox", id: `${prefix}-${code}`, value: code, checked: chosen.includes(code),
      onchange: (e) => {
        const next = e.target.checked
          ? [...chosen.filter((c) => c !== code), code]
          : chosen.filter((c) => c !== code);
        chosen = next;
        onChange(next);
      },
    });
    return el("label", { class: "check", for: `${prefix}-${code}` },
      input, el("span", { lang: code }, name), beta ? el("small", {}, "beta") : "");
  }));
}

// Asks which languages to read new documents in. Resolves to a list, or null.
function pickLanguages(names) {
  const dialog = $("pick");
  let chosen = state.read.length ? [...state.read] : [lang];
  $("pick-files").textContent = names.join(", ");
  const update = () => { $("pick-ok").disabled = !chosen.length; };
  languageChecks($("pick-langs"), chosen, (next) => { chosen = next; update(); }, "pick");
  update();
  dialog.returnValue = "";
  dialog.showModal();
  dialog.querySelector(`#pick-${chosen[0]}`)?.focus();
  return new Promise((resolve) => {
    dialog.addEventListener("close", () => {
      resolve(dialog.returnValue === "ok" && chosen.length ? chosen : null);
    }, { once: true });
  });
}

function setReading(list) {
  const added = list.filter((c) => !state.read.includes(c));
  state.read = list;
  state.report = [...new Set([...state.report, ...added])];
  if (!list.includes(state.view)) state.view = list[0];
  useFonts();
  save();
  translateCurrent();
}

/* ---------- Upload and reading ---------- */

function show(view) {
  for (const id of ["home", "loading", "result"]) $(id).hidden = id !== view;
  scrollTo(0, 0);
}

// Phone photos are often over the limit, so shrink them here first.
async function prepare(file) {
  const fine = ["image/jpeg", "image/png", "image/webp"].includes(file.type);
  if (file.type.startsWith("image/") && (!fine || file.size > MAX_BYTES * 0.9)) {
    let bitmap;
    try { bitmap = await createImageBitmap(file); } catch { throw new ApiError("unsupported"); }
    const scale = Math.min(1, 2600 / Math.max(bitmap.width, bitmap.height));
    const canvas = el("canvas");
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    const context = canvas.getContext("2d");
    context.fillStyle = "#fff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise((done) => canvas.toBlob(done, "image/jpeg", 0.85));
    if (!blob) throw new ApiError("unsupported");
    file = new File([blob], file.name, { type: "image/jpeg" });
  }
  if (file.size > MAX_BYTES) throw new ApiError("too_large");
  return file;
}

// items: [{ name, get }] where get() returns the File
async function addDocuments(items) {
  if (!items.length || $("pick").open) return;
  const errorBox = $(ready().length ? "panel-error" : "error");
  showError(errorBox, null);
  const room = MAX_DOCS - state.docs.length;
  if (room <= 0) {
    showError(errorBox, null, t("max_docs", { n: MAX_DOCS }));
    return;
  }
  const chosen = await pickLanguages(items.slice(0, room).map((i) => i.name));
  if (!chosen) return;
  setReading(chosen);
  if (items.length > room) showError(errorBox, null, t("max_docs", { n: MAX_DOCS }));
  for (const item of items.slice(0, room)) {
    const id = newId();
    state.docs.push({ id, name: item.name, status: "waiting", results: {} });
    files.set(id, item.get);
    queue.push(id);
  }
  renderAll();
  readNext();
}

let timer = null;
function startLoading(name) {
  $("loading-file").textContent = name;
  const started = Date.now();
  const tick = () => {
    $("elapsed").textContent = t("seconds", { n: Math.round((Date.now() - started) / 1000) });
  };
  tick();
  clearInterval(timer);
  timer = setInterval(tick, 1000);
  show("loading");
  $("loading-title").focus({ preventScroll: true });
}

async function readNext() {
  if (running) return;
  const id = queue.shift();
  if (!id) return;
  const doc = byId(id);
  if (!doc) return readNext();
  const controller = new AbortController();
  running = { id, controller };
  doc.status = "reading";
  const first = !ready().length; // nothing to show yet, so show the reading screen
  if (first) startLoading(doc.name);
  renderPanel();
  try {
    const body = new FormData();
    body.append("file", await prepare(await files.get(id)()));
    const base = state.read.includes(lang) ? lang : state.read[0];
    body.append("language", base);
    controller.signal.throwIfAborted();
    const data = await (await api("analyze", { body, signal: controller.signal })).json();
    Object.assign(doc, {
      status: "ready", text: data.text, truncated: data.truncated,
      base: data.language, results: { [data.language]: data.analysis },
    });
    if (!state.chatDocs.length) state.chatDocs = [id];
    if (currentDoc()?.status !== "ready") {
      state.current = id;
      filter = "all";
      show("result");
      renderAll();
      $("verdict").focus({ preventScroll: true });
    } else {
      renderPanel();
      renderChat();
    }
    save();
    translateCurrent();
  } catch (e) {
    const removed = !state.docs.includes(doc); // the reader took it off the list
    const nothing = !ready().length; // so the reading screen is showing
    if (removed || e.name === "AbortError" || nothing) {
      state.docs = state.docs.filter((d) => d !== doc);
      if (nothing && !removed && e.name !== "AbortError") showError($("error"), e);
    } else {
      doc.status = "failed";
      doc.error = e;
      if (!(e instanceof ApiError)) console.error(e);
    }
    if (nothing) show("home");
    renderAll();
  } finally {
    files.delete(id);
    running = null;
    clearInterval(timer);
    $("file").value = "";
    $("more").value = "";
    readNext();
  }
}

function removeDocument(id) {
  if (running?.id === id) running.controller.abort();
  const at = queue.indexOf(id);
  if (at >= 0) queue.splice(at, 1);
  files.delete(id);
  state.docs = state.docs.filter((d) => d.id !== id);
  state.chatDocs = state.chatDocs.filter((d) => d !== id);
  if (state.current === id) {
    state.current = ready()[0]?.id ?? null;
    filter = "all";
  }
  if (!state.chatDocs.length && ready().length) state.chatDocs = [ready()[0].id];
  save();
  if (!ready().length) {
    // Nothing left to show: drop failed files and wait for one still being read.
    state.docs = state.docs.filter((d) => d.status !== "failed");
    const reading = running && byId(running.id);
    if (reading) {
      closePanel();
      startLoading(reading.name);
    }
  }
  if (!state.docs.length) {
    closePanel();
    state.chat = [];
    show("home");
    $("main").focus({ preventScroll: true });
  }
  renderAll();
}

/* ---------- Translation ---------- */

// Two at a time: enough to be quick without tripping the AI service's limits.
let active = 0;
const slots = [];
async function inSlot(work) {
  while (active >= 2) await new Promise((go) => slots.push(go));
  active++;
  try { return await work(); } finally { active--; slots.shift()?.(); }
}

function translation(doc, code) {
  if (doc.results[code]) return Promise.resolve(doc.results[code]);
  const key = `${doc.id}:${code}`;
  if (!pending.has(key)) {
    failures.delete(key);
    const work = inSlot(() => postJson("translate", { analysis: doc.results[doc.base], language: code }))
      .then((response) => response.json())
      .then((analysis) => {
        doc.results[code] = analysis;
        save();
        return analysis;
      })
      .catch((e) => { failures.set(key, e); throw e; })
      .finally(() => {
        pending.delete(key);
        if (doc.id === state.current) renderResult();
      });
    pending.set(key, work);
  }
  return pending.get(key);
}

function translateCurrent() {
  const doc = currentDoc();
  if (doc?.status !== "ready") return;
  // The tab on screen first
  for (const code of [state.view, ...state.read]) translation(doc, code).catch(() => {});
  renderResult();
}

/* ---------- Result ---------- */

function renderResult() {
  const doc = currentDoc();
  if (doc?.status !== "ready" || $("result").hidden) return;
  const code = state.view;
  const analysis = doc.results[code] ?? doc.results[doc.base];
  const key = `${doc.id}:${code}`;
  const waiting = !doc.results[code] && pending.has(key);
  $("translating").hidden = !waiting;
  $("clauses").classList.toggle("busy", waiting);
  $("summary").classList.toggle("busy", waiting);
  showError($("result-error"), doc.results[code] || waiting ? null : failures.get(key));

  // Text from the analysis is in the tab's language, not necessarily the interface's.
  const shownIn = doc.results[code] ? code : doc.base;
  for (const id of ["doc-type", "summary", "clauses"]) $(id).lang = shownIn;

  renderTabs(doc);
  const { counts } = analysis;
  const worst = LEVELS.find((level) => counts[level]) ?? "none";
  $("doc-type").textContent = analysis.document_type;
  $("doc-name").textContent = doc.name;
  $("verdict").textContent = t(`verdict_${worst}`);
  $("summary").textContent = analysis.summary;
  $("truncated").hidden = !doc.truncated;
  $("tally").replaceChildren(...LEVELS.map((level) =>
    el("div", { class: `r-${level}` }, el("b", {}, String(counts[level])), t(level))));
  $("clauses-section").hidden = $("tally").hidden = !analysis.clauses.length;

  const options = ["all", ...LEVELS.filter((level) => counts[level])];
  if (!options.includes(filter)) filter = "all";
  $("filters").setAttribute("aria-label", t("clauses_title"));
  $("filters").replaceChildren(...options.map((option) =>
    el("button", {
      type: "button",
      "aria-pressed": String(option === filter),
      onclick: () => {
        filter = option;
        renderResult();
        $("filters").querySelector('[aria-pressed="true"]').focus();
      },
    }, `${t(option)} (${option === "all" ? analysis.clauses.length : counts[option]})`)));

  const ordered = LEVELS.flatMap((level) => analysis.clauses.filter((c) => c.risk_level === level));
  $("clauses").replaceChildren(...ordered
    .filter((c) => filter === "all" || c.risk_level === filter)
    .map(clauseCard));
}

function renderTabs(doc) {
  const box = $("tabs");
  box.hidden = state.read.length < 2;
  box.replaceChildren(...state.read.map((code) => el("button", {
    type: "button", lang: code,
    "aria-pressed": String(code === state.view),
    class: pending.has(`${doc.id}:${code}`) ? "working" : null,
    onclick: () => {
      state.view = code;
      save();
      translation(doc, code).catch(() => {});
      renderResult();
      $("tabs").querySelector('[aria-pressed="true"]').focus();
    },
  }, nameOf(code))));
}

function clauseCard(clause) {
  const level = clause.risk_level;
  const askAbout = () => {
    state.chatDocs = [state.current];
    openChat();
    ask(t("ask_about_question", { name: clause.clause_type }));
  };
  return el("article", { class: "clause" },
    el("header", {},
      el("h3", {}, clause.clause_type),
      el("span", { class: `level m-${level}`, lang }, t(level))),
    el("div", { class: "cols" },
      el("div", {},
        el("h4", { lang }, t("original")),
        // The document's own language is unknown, so do not claim the page's.
        el("blockquote", { lang: "" }, el("mark", { class: `m-${level}` }, clause.original_text))),
      el("div", {},
        el("h4", { lang }, t("meaning")),
        el("p", {}, clause.plain_explanation),
        el("h4", { class: "action", lang }, t("action")),
        el("p", {}, clause.recommendation),
        el("button", { class: "link ask", type: "button", lang, onclick: askAbout }, t("ask_about")))));
}

/* ---------- Side panel ---------- */

const worstOf = (doc) => {
  const { counts } = doc.results[doc.base];
  return LEVELS.find((level) => counts[level]);
};

function renderPanel() {
  $("doc-count").textContent = String(state.docs.length);
  $("docs").replaceChildren(...state.docs.map((doc) => {
    const worst = doc.status === "ready" ? worstOf(doc) : null;
    const status = {
      waiting: t("doc_waiting"),
      reading: t("doc_reading"),
      failed: doc.error ? `${t("doc_failed")}. ${message(doc.error)}` : t("doc_failed"),
      ready: worst ? t(worst) : t("verdict_none"),
    }[doc.status];
    const open = () => {
      state.current = doc.id;
      filter = "all";
      save();
      closePanel();
      translateCurrent();
      renderPanel();
      scrollTo(0, 0);
      $("verdict").focus({ preventScroll: true });
    };
    return el("li", { class: `item ${doc.status}`, "aria-current": doc.id === state.current ? "true" : null },
      el("button", { class: "item-open", type: "button", disabled: doc.status !== "ready", onclick: open },
        el("span", { class: "item-name" }, doc.name),
        el("span", { class: `item-status ${worst ? `m-${worst}` : ""}` }, status)),
      el("button", {
        class: "round small", type: "button", "aria-label": t("remove_document", { name: doc.name }),
        onclick: () => removeDocument(doc.id),
      }, el("span", { "aria-hidden": "true" }, "×")));
  }));
  languageChecks($("read-langs"), state.read, (next) => {
    if (!next.length) return renderPanel(); // keep at least one
    setReading(next);
    renderPanel();
  }, "read");
  renderReportBox();
}

function renderReportBox() {
  const doc = currentDoc();
  $("report-for").textContent = doc ? t("report_for", { name: doc.name }) : "";
  languageChecks($("report-langs"), state.report, (next) => {
    state.report = next;
    save();
    $("report-go").disabled = !next.length || !currentDoc();
  }, "report");
  $("report-go").disabled = !state.report.length || doc?.status !== "ready";
}

let panelReturn = null;
const drawer = () => matchMedia("(max-width: 1000px)").matches;
function openPanel(focusId) {
  if (drawer()) {
    panelReturn = document.activeElement;
    $("panel").classList.add("open");
    $("scrim").hidden = false;
    $("panel-open").setAttribute("aria-expanded", "true");
  }
  const target = $(focusId ?? "panel-close");
  target.scrollIntoView({ block: "nearest" });
  target.focus({ preventScroll: true });
}
function closePanel() {
  if (!$("panel").classList.contains("open")) return;
  $("panel").classList.remove("open");
  $("scrim").hidden = true;
  $("panel-open").setAttribute("aria-expanded", "false");
  panelReturn?.focus?.();
  panelReturn = null;
}

async function download() {
  const doc = currentDoc();
  if (doc?.status !== "ready" || !state.report.length) return;
  const button = $("report-go");
  const label = button.querySelector("span");
  // The tab on screen first, then the rest in the usual order.
  const codes = [state.view, ...CODES].filter((c, i, all) => state.report.includes(c) && all.indexOf(c) === i);
  const missing = codes.filter((c) => !doc.results[c]).length;
  button.disabled = true;
  label.textContent = missing ? t("report_translating", { n: missing }) : t("preparing");
  showError($("report-error"), null);
  try {
    const sections = await Promise.all(codes.map(async (language) =>
      ({ language, analysis: await translation(doc, language) })));
    label.textContent = t("preparing");
    const response = await postJson("report", { sections, filename: doc.name.slice(0, 300) });
    const url = URL.createObjectURL(await response.blob());
    const link = el("a", { href: url, download: `LexAI-report-${doc.name.replace(/\.\w+$/, "")}.pdf` });
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  } catch (e) {
    showError($("report-error"), e);
  } finally {
    button.disabled = !state.report.length;
    label.textContent = t("report_download");
  }
}

/* ---------- Chat ---------- */

function bubble(role, text, docs) {
  const node = el("div", { class: `msg ${role}` }, text);
  if (docs?.length && ready().length > 1) node.append(el("small", {}, docs.join(", ")));
  return node;
}

// Put the latest question at the top, so a long answer is read from its start.
function scrollChat() {
  const log = $("log");
  const last = [...log.querySelectorAll(".msg.user")].at(-1);
  log.scrollTop = last ? last.offsetTop - log.offsetTop - 14 : 0;
}

function chosenForChat() {
  return state.chatDocs.map(byId).filter((d) => d?.status === "ready");
}

// The greeting lists every document, so the reader can tick the ones to ask about.
function greeting(docs) {
  const full = state.chatDocs.length >= MAX_CHAT_DOCS;
  return el("div", { class: "msg assistant hello" },
    el("p", { class: "hi" }, t("chat_hi")),
    el("p", {}, t("chat_pick")),
    el("div", { class: "pick-docs", role: "group", "aria-label": t("chat_pick") },
      ...docs.map((doc) => {
        const ticked = state.chatDocs.includes(doc.id);
        return el("label", { class: "doc-chip" },
          el("input", {
            type: "checkbox", checked: ticked, disabled: !ticked && full,
            onchange: (e) => {
              state.chatDocs = e.target.checked
                ? [...state.chatDocs, doc.id]
                : state.chatDocs.filter((id) => id !== doc.id);
              save();
              renderChat(true);
            },
          }),
          el("span", {}, doc.name));
      })),
    full && docs.length > MAX_CHAT_DOCS ? el("p", { class: "small" }, t("chat_max", { n: MAX_CHAT_DOCS })) : "");
}

function renderChat(keepScroll = false) {
  const log = $("log");
  const top = log.scrollTop;
  const focused = document.activeElement?.closest?.(".doc-chip")?.textContent;
  const docs = ready();
  const chosen = chosenForChat();
  log.replaceChildren();
  if (!docs.length) log.append(bubble("assistant", t("chat_empty")));
  else {
    log.append(greeting(docs), ...state.chat.map((turn) => bubble(turn.role, turn.text, turn.docs)));
    if (chatBusy) log.append(bubble("assistant", t("chat_thinking")));
    else if (!state.chat.length && chosen.length) {
      log.append(el("div", { class: "suggest" }, ...["q1", "q2", "q3"].map((key) =>
        el("button", { type: "button", onclick: () => { $("question").focus(); ask(t(key)); } }, t(key)))));
    }
  }
  const tooMuch = chosen.reduce((sum, d) => sum + d.text.length, 0) > MAX_CHAT_CHARS;
  $("asking").hidden = !docs.length;
  $("asking").classList.toggle("warn", !chosen.length || tooMuch);
  $("asking").textContent = !chosen.length ? t("chat_pick_none")
    : tooMuch ? t("chat_too_much")
    : t("chat_asking", { names: chosen.map((d) => d.name).join(", ") });
  $("question").disabled = !docs.length;
  $("send").disabled = !chosen.length || tooMuch || chatBusy;
  if (keepScroll) {
    log.scrollTop = top;
    if (focused) [...log.querySelectorAll(".doc-chip")].find((c) => c.textContent === focused)?.querySelector("input").focus();
  } else scrollChat();
}

async function ask(question) {
  question = question.trim().slice(0, 1000);
  const chosen = chosenForChat();
  if (!question || !chosen.length || chatBusy) return;
  if (chosen.reduce((sum, d) => sum + d.text.length, 0) > MAX_CHAT_CHARS) return renderChat();
  const history = state.chat.slice(-10).map(({ role, text }) => ({ role, text }));
  const names = chosen.map((d) => d.name);
  state.chat.push({ role: "user", text: question, docs: names });
  chatBusy = true;
  renderChat();
  let failure = null;
  try {
    const body = {
      documents: chosen.map((d) => ({ name: d.name.slice(0, 300), text: d.text })),
      question, history, language: lang,
    };
    const { answer } = await (await postJson("chat", body)).json();
    state.chat.push({ role: "assistant", text: answer.slice(0, 8000) });
  } catch (e) {
    state.chat.pop(); // the question goes back in the box so it can be sent again
    failure = e;
  }
  chatBusy = false;
  save();
  renderChat();
  if (failure) {
    const node = bubble("fail", "");
    showError(node, failure);
    $("log").append(node);
    $("log").scrollTop = $("log").scrollHeight;
    if (!$("question").value) $("question").value = question;
  }
}

function openChat() {
  closePanel();
  $("chat").hidden = false;
  $("chat-open").hidden = true;
  $("chat-open").setAttribute("aria-expanded", "true");
  $(ready().length ? "question" : "chat-close").focus();
  scrollChat();
}
function closeChat() {
  $("chat").hidden = true;
  $("chat-open").hidden = false;
  $("chat-open").setAttribute("aria-expanded", "false");
  $("chat-open").focus();
}

function renderAll() {
  renderPanel();
  renderResult();
  renderChat();
}

/* ---------- Wiring ---------- */

$("language").append(...LANGUAGES.map(([code, name, , beta]) =>
  el("option", { value: code }, beta ? `${name} (beta)` : name)));
$("language").addEventListener("change", (e) => {
  const code = e.target.value;
  // Picking a language at the top also shows the result in it.
  if (ready().length) {
    if (!state.read.includes(code)) setReading([...state.read, code]);
    state.view = code;
    save();
    translateCurrent();
  }
  setLanguage(code);
});

$("theme").addEventListener("click", () => {
  const next = isDark() ? "light" : "dark";
  document.documentElement.dataset.theme = next;
  remember("lexai-theme", next);
  labelTheme();
});
matchMedia("(prefers-color-scheme: dark)").addEventListener("change", labelTheme);

const fromFiles = (list) => [...list].map((file) => ({ name: file.name, get: async () => file }));
$("file").addEventListener("change", (e) => addDocuments(fromFiles(e.target.files)));
$("more").addEventListener("change", (e) => addDocuments(fromFiles(e.target.files)));
$("sample").addEventListener("click", () => addDocuments([{
  name: "sample-agreement.pdf",
  get: async () => {
    const response = await fetch("/sample-agreement.pdf").catch(() => null);
    if (!response?.ok) throw new ApiError("network");
    return new File([await response.blob()], "sample-agreement.pdf", { type: "application/pdf" });
  },
}]));

// Accept a drop anywhere, so a near miss does not make the browser open the file.
addEventListener("dragover", (e) => { e.preventDefault(); $("drop").classList.add("over"); });
addEventListener("dragleave", (e) => { if (!e.relatedTarget) $("drop").classList.remove("over"); });
addEventListener("drop", (e) => {
  e.preventDefault();
  $("drop").classList.remove("over");
  if ($("loading").hidden) addDocuments(fromFiles(e.dataTransfer.files));
});

$("cancel").addEventListener("click", () => {
  for (const id of queue.splice(0)) state.docs = state.docs.filter((d) => d.id !== id);
  running?.controller.abort();
});
$("download").addEventListener("click", () => openPanel("report-go"));
$("report-go").addEventListener("click", download);
$("again").addEventListener("click", () => $("more").click());
$("clear-all").addEventListener("click", () => {
  for (const doc of [...state.docs]) removeDocument(doc.id);
});
$("panel-open").addEventListener("click", () => openPanel());
$("panel-close").addEventListener("click", closePanel);
$("scrim").addEventListener("click", closePanel);
addEventListener("keydown", (e) => {
  if (e.key === "Escape" && $("panel").classList.contains("open") && !$("pick").open) closePanel();
});

$("chat-open").addEventListener("click", openChat);
$("chat-close").addEventListener("click", closeChat);
$("chat").addEventListener("keydown", (e) => { if (e.key === "Escape") closeChat(); });
$("chat-form").addEventListener("submit", (e) => {
  e.preventDefault();
  if (chatBusy || $("send").disabled) return;
  const question = $("question").value;
  $("question").value = "";
  ask(question);
});
$("question").addEventListener("keydown", (e) => {
  // isComposing: Enter also confirms a word in Indian-language keyboards
  if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
    e.preventDefault();
    $("chat-form").requestSubmit();
  }
});

restore();
const known = (code) => CODES.includes(code);
const initial = [recall("lexai-language"), ...navigator.languages.map((l) => l.split("-")[0])].find(known) ?? "en";
$("language").value = initial;
if (ready().length) show("result");
setLanguage(initial);
