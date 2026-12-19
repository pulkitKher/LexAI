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
const LEVELS = ["high", "medium", "low"];
const MAX_BYTES = 4 * 1024 * 1024;
const STORE = "lexai-document";

const $ = (id) => document.getElementById(id);
let strings = {};
let lang = "en";
let doc = null; // { name, text, truncated, base, results: { [lang]: analysis }, chat: [] }
let filter = "all";
let request = null; // AbortController of the running analysis
let chatBusy = false;

const t = (key, values = {}) =>
  (strings[key] ?? key).replace(/\{(\w+)\}/g, (all, name) => values[name] ?? all);

// Builds elements with text nodes only, so document text can never run as HTML.
function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key.startsWith("on")) node.addEventListener(key.slice(2), value);
    else node.setAttribute(key, value);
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
function saveDoc() {
  try {
    if (doc) sessionStorage.setItem(STORE, JSON.stringify(doc));
    else sessionStorage.removeItem(STORE);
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

function showError(node, error) {
  node.hidden = !error;
  node.textContent = error ? t(`err_${error instanceof ApiError ? error.code : "failed"}`) : "";
  if (error && !(error instanceof ApiError)) console.error(error);
}

/* ---------- Language and theme ---------- */

function loadFont(font) {
  document.documentElement.style.setProperty("--script", `"${font ?? "Anek Latin"}"`);
  if (!font || document.querySelector(`link[data-font="${font}"]`)) return;
  document.head.append(el("link", {
    rel: "stylesheet", "data-font": font,
    href: `https://fonts.googleapis.com/css2?family=${font.replace(" ", "+")}:wght@400;500;600;700&display=swap`,
  }));
}

async function setLanguage(code) {
  const [, , font, beta] = LANGUAGES.find(([c]) => c === code);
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
  loadFont(font);
  remember("lexai-language", code);
  document.documentElement.lang = code;
  for (const node of document.querySelectorAll("[data-i18n]")) node.textContent = t(node.dataset.i18n);
  document.title = `LexAI: ${t("hero_title")}`;
  $("beta").hidden = !beta;
  $("chat-close").setAttribute("aria-label", t("chat_close"));
  $("send").setAttribute("aria-label", t("chat_send"));
  $("question").placeholder = t("chat_placeholder");
  labelTheme();
  showError($("error"), null);
  showError($("result-error"), null);
  renderChat();
  if (doc) await showResult();
}

const isDark = () =>
  (document.documentElement.dataset.theme ??
    (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light")) === "dark";

function labelTheme() {
  $("theme").setAttribute("aria-label", t(isDark() ? "theme_to_light" : "theme_to_dark"));
  $("theme").querySelector("use").setAttribute("href", isDark() ? "#i-sun" : "#i-moon");
}

/* ---------- Upload and analysis ---------- */

function show(view) {
  for (const id of ["home", "loading", "result"]) $(id).hidden = id !== view;
  scrollTo(0, 0);
}

// Phone photos are often over the limit, so shrink them here first.
async function prepare(file) {
  const ready = ["image/jpeg", "image/png", "image/webp"].includes(file.type);
  if (file.type.startsWith("image/") && (!ready || file.size > MAX_BYTES * 0.9)) {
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

async function analyze(getFile, name) {
  if (request) return;
  request = new AbortController();
  const { signal } = request;
  showError($("error"), null);
  $("loading-file").textContent = name;
  const started = Date.now();
  const tick = () => {
    $("elapsed").textContent = t("seconds", { n: Math.round((Date.now() - started) / 1000) });
  };
  tick();
  const timer = setInterval(tick, 1000);
  show("loading");
  $("loading-title").focus({ preventScroll: true });
  try {
    const body = new FormData();
    body.append("file", await prepare(await getFile()));
    body.append("language", lang);
    signal.throwIfAborted();
    const data = await (await api("analyze", { body, signal })).json();
    doc = {
      name, text: data.text, truncated: data.truncated, base: data.language,
      results: { [data.language]: data.analysis }, chat: [],
    };
    filter = "all";
    saveDoc();
    renderChat();
    show("result");
    const ready = showResult();
    $("verdict").focus({ preventScroll: true });
    await ready;
  } catch (e) {
    show("home");
    if (e.name !== "AbortError") showError($("error"), e);
  } finally {
    clearInterval(timer);
    request = null;
    $("file").value = "";
  }
}

/* ---------- Result ---------- */

const shown = () => doc.results[lang] ?? doc.results[doc.base];

function setTranslating(on) {
  $("translating").hidden = !on;
  $("clauses").classList.toggle("busy", on);
}

async function showResult() {
  const current = doc;
  const wanted = lang;
  setTranslating(!doc.results[wanted]);
  renderResult(shown()); // the original stays readable while a translation is made
  if (doc.results[wanted]) return;
  let failure = null;
  try {
    const body = { analysis: doc.results[doc.base], language: wanted };
    current.results[wanted] = await (await postJson("translate", body)).json();
  } catch (e) {
    failure = e;
  }
  if (doc !== current) return;
  saveDoc();
  if (lang !== wanted) return;
  setTranslating(false);
  showError($("result-error"), failure);
  renderResult(shown());
}

function renderResult(analysis) {
  const { counts } = analysis;
  const worst = LEVELS.find((level) => counts[level]) ?? "none";
  $("doc-type").textContent = analysis.document_type;
  $("verdict").textContent = t(`verdict_${worst}`);
  $("summary").textContent = analysis.summary;
  $("truncated").hidden = !doc.truncated;
  $("tally").replaceChildren(...LEVELS.map((level) =>
    el("div", { class: `r-${level}` }, el("b", {}, String(counts[level])), t(level))));
  $("clauses-section").hidden = $("tally").hidden = !analysis.clauses.length;

  const options = ["all", ...LEVELS.filter((level) => counts[level])];
  $("filters").setAttribute("aria-label", t("clauses_title"));
  $("filters").replaceChildren(...options.map((option) =>
    el("button", {
      type: "button",
      "aria-pressed": String(option === filter),
      onclick: () => {
        filter = option;
        renderResult(shown());
        $("filters").querySelector('[aria-pressed="true"]').focus();
      },
    }, `${t(option)} (${option === "all" ? analysis.clauses.length : counts[option]})`)));

  const ordered = LEVELS.flatMap((level) => analysis.clauses.filter((c) => c.risk_level === level));
  $("clauses").replaceChildren(...ordered
    .filter((c) => filter === "all" || c.risk_level === filter)
    .map(clauseCard));
}

function clauseCard(clause) {
  const level = clause.risk_level;
  const askAbout = () => {
    openChat();
    ask(t("ask_about_question", { name: clause.clause_type }));
  };
  return el("article", { class: "clause" },
    el("header", {},
      el("h3", {}, clause.clause_type),
      el("span", { class: `level m-${level}` }, t(level))),
    el("div", { class: "cols" },
      el("div", {},
        el("h4", {}, t("original")),
        // The document's own language is unknown, so do not claim the page's.
        el("blockquote", { lang: "" }, el("mark", { class: `m-${level}` }, clause.original_text))),
      el("div", {},
        el("h4", {}, t("meaning")),
        el("p", {}, clause.plain_explanation),
        el("h4", { class: "action" }, t("action")),
        el("p", {}, clause.recommendation),
        el("button", { class: "link ask", type: "button", onclick: askAbout }, t("ask_about")))));
}

async function download() {
  const button = $("download");
  const label = button.querySelector("span");
  button.disabled = true;
  label.textContent = t("preparing");
  showError($("result-error"), null);
  try {
    const { name } = doc;
    const language = doc.results[lang] ? lang : doc.base;
    const response = await postJson("report", { analysis: shown(), language, filename: name.slice(0, 300) });
    const url = URL.createObjectURL(await response.blob());
    const link = el("a", { href: url, download: `LexAI-report-${name.replace(/\.\w+$/, "")}.pdf` });
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  } catch (e) {
    showError($("result-error"), e);
  } finally {
    button.disabled = false;
    label.textContent = t("download");
  }
}

/* ---------- Chat ---------- */

const bubble = (role, text) => el("div", { class: `msg ${role}` }, text);

// Put the latest question at the top, so a long answer is read from its start.
function scrollChat() {
  const log = $("log");
  const last = [...log.querySelectorAll(".msg.user")].at(-1);
  log.scrollTop = last ? last.offsetTop - log.offsetTop - 14 : 0;
}

function renderChat() {
  const log = $("log");
  log.replaceChildren(bubble("assistant", t(doc ? "chat_hello" : "chat_empty")));
  if (doc) {
    log.append(...doc.chat.map((turn) => bubble(turn.role, turn.text)));
    if (chatBusy) log.append(bubble("assistant", t("chat_thinking")));
    else if (!doc.chat.length) {
      log.append(el("div", { class: "suggest" }, ...["q1", "q2", "q3"].map((key) =>
        el("button", { type: "button", onclick: () => { $("question").focus(); ask(t(key)); } }, t(key)))));
    }
  }
  $("question").disabled = !doc;
  $("send").disabled = !doc || chatBusy;
  scrollChat();
}

async function ask(question) {
  question = question.trim().slice(0, 1000);
  if (!question || !doc || chatBusy) return;
  const current = doc;
  const history = doc.chat.slice(-10);
  doc.chat.push({ role: "user", text: question });
  chatBusy = true;
  renderChat();
  let failure = null;
  try {
    const body = { text: doc.text, question, history, language: lang };
    const { answer } = await (await postJson("chat", body)).json();
    current.chat.push({ role: "assistant", text: answer.slice(0, 8000) });
  } catch (e) {
    current.chat.pop(); // the question goes back in the box so it can be sent again
    failure = e;
  }
  chatBusy = false;
  if (doc === current) saveDoc();
  renderChat();
  if (failure && doc === current) {
    const node = bubble("fail", "");
    showError(node, failure);
    $("log").append(node);
    $("log").scrollTop = $("log").scrollHeight;
    if (!$("question").value) $("question").value = question;
  }
}

function openChat() {
  $("chat").hidden = false;
  $("chat-open").hidden = true;
  $("chat-open").setAttribute("aria-expanded", "true");
  $(doc ? "question" : "chat-close").focus();
  scrollChat();
}
function closeChat() {
  $("chat").hidden = true;
  $("chat-open").hidden = false;
  $("chat-open").setAttribute("aria-expanded", "false");
  $("chat-open").focus();
}

/* ---------- Wiring ---------- */

$("language").append(...LANGUAGES.map(([code, name, , beta]) =>
  el("option", { value: code }, beta ? `${name} (beta)` : name)));
$("language").addEventListener("change", (e) => setLanguage(e.target.value));

$("theme").addEventListener("click", () => {
  const next = isDark() ? "light" : "dark";
  document.documentElement.dataset.theme = next;
  remember("lexai-theme", next);
  labelTheme();
});
matchMedia("(prefers-color-scheme: dark)").addEventListener("change", labelTheme);

const choose = (file) => file && analyze(async () => file, file.name);
$("file").addEventListener("change", (e) => choose(e.target.files[0]));
$("sample").addEventListener("click", () => analyze(async () => {
  const response = await fetch("/sample-agreement.pdf").catch(() => null);
  if (!response?.ok) throw new ApiError("network");
  return new File([await response.blob()], "sample-agreement.pdf", { type: "application/pdf" });
}, "sample-agreement.pdf"));

// Accept a drop anywhere, so a near miss does not make the browser open the file.
addEventListener("dragover", (e) => { e.preventDefault(); $("drop").classList.add("over"); });
addEventListener("dragleave", (e) => { if (!e.relatedTarget) $("drop").classList.remove("over"); });
addEventListener("drop", (e) => {
  e.preventDefault();
  $("drop").classList.remove("over");
  if (!$("home").hidden) choose(e.dataTransfer.files[0]);
});

$("cancel").addEventListener("click", () => request?.abort());
$("download").addEventListener("click", download);
$("again").addEventListener("click", () => {
  doc = null;
  saveDoc();
  renderChat();
  show("home");
  $("main").focus({ preventScroll: true });
});

$("chat-open").addEventListener("click", openChat);
$("chat-close").addEventListener("click", closeChat);
$("chat").addEventListener("keydown", (e) => { if (e.key === "Escape") closeChat(); });
$("chat-form").addEventListener("submit", (e) => {
  e.preventDefault();
  if (chatBusy) return;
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

try { doc = JSON.parse(sessionStorage.getItem(STORE)); } catch {}
const known = (code) => LANGUAGES.some(([c]) => c === code);
const initial = [recall("lexai-language"), ...navigator.languages.map((l) => l.split("-")[0])].find(known) ?? "en";
$("language").value = initial;
if (doc) show("result");
setLanguage(initial);
