"use strict";

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => document.querySelectorAll(sel);

const API_URL = "https://rika-ai-api.nguyentiendungdz765hd.workers.dev";
const RIKA_MODEL = "./hiyori_pro_t11.model3.json";

const STORAGE_KEY = "rika_ai_conversations_v2";
const SETTINGS_KEY = "rika_ai_settings_v2";
const SUBJECT_KEY = "rika_subject_v2";

/* ===== LOCK CONFIG ===== */
const LOCK_HASH_KEY    = "rika_lock_hash_v1";
const LOCK_REMEMBER_KEY= "rika_lock_remember_until";
const LOCK_SESSION_KEY = "rika_lock_unlocked_session";
const LOCK_ATTEMPTS_KEY= "rika_lock_attempts";
const LOCK_MAX_ATTEMPTS= 5;
const LOCK_COOLDOWN_MS = 60_000;
const LOCK_REMEMBER_MS = 7 * 24 * 60 * 60 * 1000;
const DEFAULT_PIN      = "123456";

const MAX_HISTORY = 40;
const MAX_MESSAGES_PER_CHAT = 100;
const API_TIMEOUT_MS = 45000;
const MAX_CONTEXT_MESSAGES = 30;

const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
const MAX_TEXT_PREVIEW_CHARS = 20000;
const TEXT_EXTS = new Set(["txt", "md", "json", "csv", "log", "xml", "html", "htm", "css", "js", "ts", "py", "java", "c", "cpp", "rs", "go", "sh", "yml", "yaml"]);
const IMAGE_EXTS = new Set(["png", "jpg", "jpeg", "webp", "gif"]);

const SUBJECT_NAMES = {
  toan: "Toán", ly: "Vật Lý", hoa: "Hóa Học", van: "Ngữ Văn",
  anh: "Tiếng Anh", sinh: "Sinh Học", su: "Lịch Sử", dia: "Địa Lý", tin: "Tin Học"
};

const PROVIDER_INFO = {
  openrouter: { name: "Rika 0.1", desc: "OpenRouter — tự động chọn model miễn phí tốt nhất" },
  openai: { name: "Rika 0.2", desc: "OpenAI — GPT-4o-mini, cân bằng tốc độ & trí tuệ" }
};

const COMPOSER_MODELS = [
  { id: "openrouter", name: "Rika 0.1" },
  { id: "openai", name: "Rika 0.2" }
];

const DEFAULT_SETTINGS = {
  memoryEnabled: false,
  memoryNote: "",
  darkMode: false,
  provider: "openrouter",
  shortAnswers: false,
  tone: "friendly",
  lockEnabled: false,
  lockRemember: false,
  character: "rika"
};

const REDUCED_MOTION = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches || false;

let chats = [];
let currentChatId = null;
let settings = { ...DEFAULT_SETTINGS };
let isSending = false;
let toastTimer = null;
let selectedSubject = "";
let pendingAttachments = [];
let currentAbortController = null;

let iruApp = null;
let iruModel = null;
let iruLoading = false;
let iruFailed = false;
let iruResizeObserver = null;
let iruZoomScale = 1;

let globeRenderer = null, globeScene = null, globeCamera = null;
let globeObject = null, globeAtmosphere = null, globeStars = null;
let globeFrame = null, globeResizeObserver = null;

let composer452 = null;
let composer452ModelIndex = 0;

let otpInstance = null;

try { selectedSubject = localStorage.getItem(SUBJECT_KEY) || ""; } catch {}

function makeId() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 9);
}

function showToast(msg) {
  const toast = $("#toast");
  if (!toast) return;
  toast.textContent = msg;
  toast.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove("show"), 2600);
}

function escapeHTML(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;")
    .replace(/\u0000/g, "");
}

function saveJSON(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch (error) {
    console.warn("Không lưu được:", error);
    if (error.name === "QuotaExceededError" && key === STORAGE_KEY && chats.length > 1) {
      const currentId = currentChatId;
      let trimmed = chats.slice(0, Math.max(1, chats.length - 1));
      if (currentId && !trimmed.find((c) => c.id === currentId)) {
        const current = chats.find((c) => c.id === currentId);
        if (current) trimmed = [current, ...trimmed.filter((c) => c.id !== currentId)];
      }
      chats = trimmed;
      try { localStorage.setItem(key, JSON.stringify(chats)); } catch {}
      if (!chats.find((c) => c.id === currentChatId)) {
        currentChatId = chats[0]?.id || null;
        renderHistory();
        renderMessages();
        updateChatTitle();
      }
      showToast("Bộ nhớ đầy, đã xoá cuộc trò chuyện cũ nhất.");
    } else {
      showToast("Không thể lưu dữ liệu.");
    }
  }
}

function loadJSON(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch { return fallback; }
}

function makeTitle(text) {
  const clean = String(text || "Cuộc trò chuyện mới").replace(/\s+/g, " ").trim();
  if (!clean) return "Cuộc trò chuyện mới";
  if (clean.length <= 34) return clean;
  const cut = clean.slice(0, 34);
  const lastSpace = cut.lastIndexOf(" ");
  return (lastSpace > 22 ? cut.slice(0, lastSpace) : cut) + "…";
}

function humanSize(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0B";
  if (bytes < 1024) return bytes + "B";
  if (bytes < 1048576) return Math.max(1, Math.round(bytes / 1024)) + "KB";
  return (bytes / 1048576).toFixed(1) + "MB";
}

function getExt(name) {
  const match = /\.([a-z0-9]+)$/i.exec(name || "");
  return match ? match[1].toLowerCase() : "";
}

function getCurrentChat() {
  return chats.find((chat) => chat.id === currentChatId) || null;
}

function saveChats() {
  chats = chats.slice(0, MAX_HISTORY);
  saveJSON(STORAGE_KEY, chats);
}

function saveSettings() {
  saveJSON(SETTINGS_KEY, settings);
}

function normalizeChats() {
  const stored = loadJSON(STORAGE_KEY, []);
  if (!Array.isArray(stored)) { chats = []; return; }
  chats = stored
    .filter((c) => c && Array.isArray(c.messages))
    .map((c) => ({
      id: String(c.id || makeId()),
      title: makeTitle(c.title),
      createdAt: Number(c.createdAt) || Date.now(),
      updatedAt: Number(c.updatedAt) || Date.now(),
      messages: c.messages
        .filter((m) => m && ["user", "assistant"].includes(m.role) && typeof m.content === "string")
        .slice(-MAX_MESSAGES_PER_CHAT)
        .map((m) => ({
          role: m.role,
          content: m.content,
          modelName: m.modelName || null,
          attachments: Array.isArray(m.attachments)
            ? m.attachments
                .filter((a) => a && typeof a.name === "string")
                .map((a) => ({
                  name: String(a.name),
                  size: Number(a.size) || 0,
                  ext: String(a.ext || getExt(a.name))
                }))
            : []
        }))
    }))
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, MAX_HISTORY);
}

function createChat() {
  abortCurrentRequest();
  const chat = {
    id: makeId(),
    title: "Cuộc trò chuyện mới",
    createdAt: Date.now(),
    updatedAt: Date.now(),
    messages: []
  };
  chats.unshift(chat);
  currentChatId = chat.id;
  isSending = false;
  syncComposerGen(false);
  removeTypingIndicator();
  clearPendingAttachments();
  saveChats();
  renderHistory();
  renderMessages();
  updateChatTitle();
  closeSidebar();
  $("#userInput")?.focus();
}

function openChat(id) {
  const chat = chats.find((item) => item.id === id);
  if (!chat) return;
  removeTypingIndicator();
  clearPendingAttachments();
  currentChatId = chat.id;
  renderHistory();
  renderMessages();
  updateChatTitle();
  closeSidebar();
}

function deleteChat(id) {
  if (!chats.find((item) => item.id === id)) return;
  showDeleteDialog(
    "Xóa cuộc trò chuyện?", 
    "Cuộc trò chuyện này sẽ bị xóa vĩnh viễn và không thể khôi phục lại.",
    () => {
      chats = chats.filter((item) => item.id !== id);
      if (currentChatId === id) currentChatId = chats[0]?.id || null;
      saveChats();
      if (!currentChatId) { createChat(); showToast("Đã xóa."); return; }
      renderHistory();
      renderMessages();
      updateChatTitle();
      showToast("Đã xóa.");
    }
  );
}

function clearAllHistory() {
  if (!chats.length) { showToast("Chưa có lịch sử."); return; }
  showDeleteDialog(
    "Xóa toàn bộ lịch sử?", 
    "Tất cả các cuộc trò chuyện sẽ bị xóa vĩnh viễn.",
    () => {
      chats = [];
      currentChatId = null;
      saveChats();
      createChat();
      showToast("Đã xóa lịch sử.");
    }
  );
}

function showDeleteDialog(title, message, onConfirm) {
  const modal = $("#confirmModal");
  if (!modal) return;

  modal.innerHTML = `
    <div class="modal-backdrop" data-close="confirmModal"></div>
    <section class="ux u436" style="width: 100%; height: auto; display: flex; justify-content: center;">
      <div class="u436-d" role="alertdialog" tabindex="-1">
        <div class="u436-ic" aria-hidden="true"></div>
        <h3 id="u436-title">${escapeHTML(title)}</h3>
        <p id="u436-desc">${escapeHTML(message)}</p>
        <div class="u436-bs">
          <button type="button" class="u436-no">Hủy</button>
          <button type="button" class="u436-ok">Xóa</button>
        </div>
      </div>
      <p class="u436-live" role="status"></p>
    </section>
  `;

  modal.classList.remove("hidden");

  const root = modal.querySelector(".u436");
  const d = root.querySelector(".u436-d");
  const ic = root.querySelector(".u436-ic");
  const no = root.querySelector(".u436-no");
  const ok = root.querySelector(".u436-ok");
  const live = root.querySelector(".u436-live");
  
  d.setAttribute("aria-labelledby", "u436-title");
  d.setAttribute("aria-describedby", "u436-desc");

  const uid = "u436" + Math.random().toString(36).slice(2, 7);
  ic.innerHTML = `<svg viewBox="0 0 32 32"><defs><clipPath id="${uid}c"><rect x="-10" y="-30" width="52" height="40.5"/></clipPath></defs>
    <g clip-path="url(#${uid}c)"><g class="doc"><path d="M12.5 -1.5h5l3 3v8h-8z"/><path d="M14.5 3.5h3.5M14.5 6h3.5" stroke-width="1.2"/></g></g>
    <g class="lid"><path d="M5.5 9.5h21"/><path d="M12.5 9V7a1.5 1.5 0 0 1 1.5-1.5h4A1.5 1.5 0 0 1 19.5 7v2"/></g>
    <g class="bd"><path d="M8 10.5l1.3 14.6a2.4 2.4 0 0 0 2.4 2.2h8.6a2.4 2.4 0 0 0 2.4-2.2L24 10.5"/><path d="M13.5 15v7.5M18.5 15v7.5"/></g></svg>`;

  let busy = false, timers = [];

  function later(fn, ms) {
    timers.push(setTimeout(() => {
      if (root.isConnected) fn();
    }, ms));
  }

  function lock(v) {
    [ok, no].forEach((b) => {
      if (v) b.setAttribute("aria-disabled", "true");
      else b.removeAttribute("aria-disabled");
    });
  }

  function closeAndCleanup() {
    root.classList.add("is-gone");
    later(() => {
      modal.classList.add("hidden");
      timers.forEach(clearTimeout);
      timers = [];
    }, REDUCED_MOTION ? 300 : 400);
  }

  function cancel() {
    if (busy) return;
    busy = true;
    lock(true);
    closeAndCleanup();
  }

  no.addEventListener("click", cancel);
  
  ok.addEventListener("click", () => {
    if (busy) return;
    busy = true;
    lock(true);
    root.classList.add("is-del");
    
    later(() => {
      live.textContent = "Đã xóa";
      closeAndCleanup();
      if (onConfirm) onConfirm();
    }, REDUCED_MOTION ? 200 : 1300);
  });

  setTimeout(() => d.focus({ preventScroll: true }), 50);
}

function renderHistory() {
  const list = $("#historyList");
  if (!list) return;
  list.replaceChildren();
  chats.forEach((chat) => {
    const row = document.createElement("div");
    row.className = "history-item";
    const open = document.createElement("button");
    open.className = "history-open" + (chat.id === currentChatId ? " selected" : "");
    open.textContent = chat.title;
    open.title = chat.title;
    open.addEventListener("click", () => openChat(chat.id));
    const remove = document.createElement("button");
    remove.className = "history-delete";
    remove.textContent = "×";
    remove.title = "Xóa";
    remove.addEventListener("click", (e) => { e.stopPropagation(); deleteChat(chat.id); });
    row.append(open, remove);
    list.appendChild(row);
  });
}

function updateChatTitle() {
  const chat = getCurrentChat();
  const title = $("#chatTitle");
  if (title) title.textContent = chat ? chat.title : "Rika AI";
}

function markdownToHTML(text) {
  let output = String(text || "");
  output = output
    .replace(/<\|ACT [^|]+\|>/g, "")
    .replace(/<\|DELAY \d+\|>/g, "")
    .replace(/<\|CALL [^|]+\|>/g, "");

  output = escapeHTML(output);

  output = output
    .replace(/\\\(/g, () => "$")
    .replace(/\\\)/g, () => "$")
    .replace(/\\\[/g, () => "$$")
    .replace(/\\\]/g, () => "$$");

  const placeholders = [];
  const stash = (html) => {
    const key = `\u0001PH${placeholders.length}\u0001`;
    placeholders.push(html);
    return key;
  };

  output = output.replace(/```([a-zA-Z0-9_+-]*)\n?([\s\S]*?)```/g, (_, lang, code) =>
    stash(`<pre><code class="language-${lang}">${code.trim()}</code></pre>`)
  );
  output = output.replace(/`([^`\n]+)`/g, (_, code) => stash(`<code>${code}</code>`));

  output = output.replace(/\$\$([\s\S]*?)\$\$/g, (_, formula) => {
    const clean = formula.replace(/<br\s*\/?>/gi, " ").trim();
    if (window.katex) {
      try { return stash(window.katex.renderToString(clean, { displayMode: true, throwOnError: false })); }
      catch { return stash(`$$${formula}$$`); }
    }
    return stash(`$$${formula}$$`);
  });
  output = output.replace(/\$([^$\n]+?)\$/g, (_, formula) => {
    const clean = formula.replace(/<br\s*\/?>/gi, " ").trim();
    if (window.katex) {
      try { return stash(window.katex.renderToString(clean, { displayMode: false, throwOnError: false })); }
      catch { return stash(`$${formula}$`); }
    }
    return stash(`$${formula}$`);
  });

  output = output.replace(/\*\*([\s\S]+?)\*\*/g, "<strong>$1</strong>");
  output = output.replace(/(^|[^*])\*([^*\n]+)\*/g, "$1<em>$2</em>");
  output = output.replace(/^### (.+)$/gm, "<h3>$1</h3>");
  output = output.replace(/^## (.+)$/gm, "<h2>$1</h2>");
  output = output.replace(/^# (.+)$/gm, "<h1>$1</h1>");
  output = output.replace(/^---$/gm, "<hr>");
  output = output.replace(/^\s*[-*] (.+)$/gm, "<li>$1</li>");
  output = output.replace(/(?:<li>.*?<\/li>\n?)+/gs, (items) => "<ul>" + items + "</ul>");

  output = output.replace(/\n/g, "<br>");
  output = output
    .replace(/<br>(?=<\/?(?:h[1-3]|ul|li|pre|hr))/g, "")
    .replace(/<\/(h[1-3]|ul|pre)><br>/g, "</$1>");

  output = output.replace(/\u0001PH(\d+)\u0001/g, (_, i) => placeholders[Number(i)] || "");
  return output;
}

async function copyText(text, msg) {
  try {
    await navigator.clipboard.writeText(text);
    showToast(msg);
  } catch {
    showToast("Không thể sao chép.");
  }
}

function makeAttachmentIcon() {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "2");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  path.setAttribute("d", "M21.44 11.05 12.25 20.24a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 1 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48");
  svg.appendChild(path);
  return svg;
}

function renderMessage(message, isNew = false) {
  const wrapper = document.createElement("article");
  wrapper.className = "message " + message.role + (isNew ? " is-new" : "");

  const avatar = document.createElement("div");
  avatar.className = "message-avatar";
  avatar.textContent = message.role === "user" ? "B" : "R";

  const content = document.createElement("div");
  content.className = "message-content";

  const name = document.createElement("div");
  name.className = "message-name";
  name.textContent = message.role === "user" ? "Bạn" : (message.modelName || "Rika");

  const body = document.createElement("div");
  body.className = "message-body";
  body.innerHTML = markdownToHTML(message.content);

  content.append(name, body);

  if (message.role === "user" && Array.isArray(message.attachments) && message.attachments.length) {
    const chips = document.createElement("div");
    chips.className = "message-attachments";
    message.attachments.forEach((att) => {
      const chip = document.createElement("span");
      chip.className = "message-attachment-chip";
      chip.appendChild(makeAttachmentIcon());
      const label = document.createElement("span");
      label.textContent = att.name;
      chip.appendChild(label);
      chips.appendChild(chip);
    });
    content.appendChild(chips);
  }

  if (message.role === "assistant") {
    const copy = document.createElement("button");
    copy.className = "copy-answer";
    copy.textContent = "Sao chép";
    copy.addEventListener("click", () => copyText(message.content, "Đã sao chép."));
    content.appendChild(copy);

    const speak = document.createElement("button");
    speak.className = "copy-answer speak-answer";
    speak.textContent = "🔊 Đọc";
    speak.addEventListener("click", () => plusSpeak(message.content, speak));
    content.appendChild(speak);

    body.querySelectorAll("pre").forEach((pre) => {
      const btn = document.createElement("button");
      btn.className = "code-copy";
      btn.textContent = "Sao chép mã";
      btn.addEventListener("click", () => {
        const code = pre.querySelector("code")?.textContent || "";
        copyText(code, "Đã sao chép mã.");
      });
      pre.insertAdjacentElement("afterend", btn);
    });
  }

  wrapper.append(avatar, content);
  return wrapper;
}

function renderMessages() {
  const box = $("#messages");
  const welcome = $("#welcomeBox");
  if (!box || !welcome) return;
  box.replaceChildren();
  const chat = getCurrentChat();
  const messages = chat ? chat.messages : [];
  welcome.classList.toggle("hidden", messages.length > 0);
  messages.forEach((msg) => box.appendChild(renderMessage(msg)));
  scrollToBottom();
}

function scrollToBottom() {
  const box = $("#chatBox");
  if (!box) return;
  requestAnimationFrame(() => { box.scrollTop = box.scrollHeight; });
}

function appendTypingIndicator() {
  const box = $("#messages");
  if (!box) return;
  removeTypingIndicator();

  const wrapper = document.createElement("article");
  wrapper.className = "message assistant";
  wrapper.id = "typingIndicator";

  const avatar = document.createElement("div");
  avatar.className = "message-avatar";
  avatar.textContent = "R";

  const content = document.createElement("div");
  content.className = "message-content";

  const name = document.createElement("div");
  name.className = "message-name";
  name.textContent = "Rika";

  const body = document.createElement("div");
  body.className = "message-body";

  const u453 = document.createElement("div");
  u453.className = "ux u453";

  const w = document.createElement("div");
  w.className = "u453-w";

  const h = document.createElement("button");
  h.type = "button";
  h.className = "u453-h";
  h.setAttribute("aria-expanded", "false");

  const ic = document.createElement("span");
  ic.className = "u453-ic";
  ic.setAttribute("aria-hidden", "true");
  ic.innerHTML = '<svg viewBox="0 0 24 24"><path d="M12 1.6c.8 5.3 5.1 9.6 10.4 10.4-5.3.8-9.6 5.1-10.4 10.4C11.2 17.1 6.9 12.8 1.6 12 6.9 11.2 11.2 6.9 12 1.6Z"/></svg>';

  const tx = document.createElement("span");
  tx.className = "u453-tx";
  const ta = document.createElement("span");
  ta.className = "u453-a";
  ta.textContent = "Đang suy nghĩ…";
  const tb = document.createElement("span");
  tb.className = "u453-b";
  tb.setAttribute("aria-hidden", "true");
  tb.textContent = "Đã suy nghĩ";
  tx.append(ta, tb);

  const cv = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  cv.setAttribute("class", "u453-cv");
  cv.setAttribute("viewBox", "0 0 24 24");
  cv.setAttribute("aria-hidden", "true");
  const cvPath = document.createElementNS("http://www.w3.org/2000/svg", "path");
  cvPath.setAttribute("d", "m9.5 6 6 6-6 6");
  cv.appendChild(cvPath);

  h.append(ic, tx, cv);

  const pn = document.createElement("div");
  pn.className = "u453-pn";
  pn.id = "u453-" + makeId();
  h.setAttribute("aria-controls", pn.id);

  const pin = document.createElement("div");
  pin.className = "u453-in";
  const ls = document.createElement("div");
  ls.className = "u453-ls";

  const STEPS = [
    "Đang phân tích câu hỏi…",
    "Đang tìm kiếm ngữ cảnh phù hợp…",
    "Đang chuẩn bị câu trả lời…"
  ];
  const lines = STEPS.map((text) => {
    const p = document.createElement("p");
    p.className = "u453-ln";
    const s1 = document.createElement("span");
    const s2 = document.createElement("span");
    s2.textContent = text;
    s1.appendChild(s2);
    p.appendChild(s1);
    ls.appendChild(p);
    return p;
  });

  pin.appendChild(ls);
  pn.appendChild(pin);

  const live = document.createElement("p");
  live.className = "u453-live";
  live.setAttribute("role", "status");

  w.append(h, pn);
  u453.append(w, live);
  body.appendChild(u453);
  content.append(name, body);
  wrapper.append(avatar, content);
  box.appendChild(wrapper);
  scrollToBottom();

  const rm = REDUCED_MOTION;
  const SPIN = 2400;
  const startTime = performance.now();
  let spin = null;

  const setOpen = (v) => {
    h.setAttribute("aria-expanded", v ? "true" : "false");
  };

  h.addEventListener("click", () => {
    setOpen(h.getAttribute("aria-expanded") !== "true");
  });
  h.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && h.getAttribute("aria-expanded") === "true") {
      e.preventDefault();
      e.stopPropagation();
      setOpen(false);
    }
  });

  if (!rm && ic.animate) {
    spin = ic.animate(
      [
        { transform: "rotate(0deg) scale(1)" },
        { transform: "rotate(180deg) scale(0.78)" },
        { transform: "rotate(360deg) scale(1)" }
      ],
      { duration: SPIN, iterations: Infinity }
    );
  }

  [450, 1500, 2650].forEach((t, i) => {
    setTimeout(() => {
      if (!wrapper.isConnected) return;
      lines[i]?.classList.add("is-on");
    }, rm ? 0 : t);
  });

  wrapper._u453Cancel = () => {
    if (spin) { try { spin.cancel(); } catch {} }
    return (performance.now() - startTime) / 1000;
  };

  wrapper._u453Finalize = () => {
    const elapsed = (performance.now() - startTime) / 1000;
    const secs = Math.max(1, Math.round(elapsed));
    finalizeThinking(wrapper, secs);
    return secs;
  };

  setTimeout(() => {
    if (!wrapper.isConnected) return;
    if (!wrapper.classList.contains("is-done")) {
      const elapsed = (performance.now() - startTime) / 1000;
      finalizeThinking(wrapper, Math.max(1, Math.round(elapsed)));
    }
  }, rm ? 800 : 4000);
}

function finalizeThinking(wrapper, secs) {
  const u453 = wrapper.querySelector(".u453");
  if (!u453 || u453.classList.contains("is-done")) return;
  u453.classList.add("is-done");

  const a = u453.querySelector(".u453-a");
  const b = u453.querySelector(".u453-b");
  if (a) a.setAttribute("aria-hidden", "true");
  if (b) {
    b.removeAttribute("aria-hidden");
    b.textContent = "Đã suy nghĩ " + secs + "s";
  }
  const h = u453.querySelector(".u453-h");
  if (h) h.setAttribute("aria-expanded", "false");
  const live = u453.querySelector(".u453-live");
  if (live) live.textContent = "Đã suy nghĩ " + secs + " giây";

  const ic = u453.querySelector(".u453-ic svg");
  if (ic && !REDUCED_MOTION) {
    const anims = ic.getAnimations?.() || [];
    anims.forEach((anim) => {
      try {
        const ct = anim.currentTime || 0;
        const p = (ct % 2400) / 2400;
        const deg = p * 360;
        const s = p < 0.5 ? 1 - 0.44 * p : 0.78 + 0.44 * (p - 0.5);
        anim.cancel();
        ic.animate(
          [
            { transform: "rotate(" + deg + "deg) scale(" + s + ")" },
            { transform: "rotate(" + Math.ceil((deg + 25) / 90) * 90 + "deg) scale(1)" }
          ],
          { duration: 750, easing: "cubic-bezier(.3,1.45,.5,1)", fill: "forwards" }
        );
      } catch {}
    });
  }
}

function removeTypingIndicator() {
  const el = $("#typingIndicator");
  if (!el) return;
  if (typeof el._u453Cancel === "function") {
    try { el._u453Cancel(); } catch {}
  }
  el.remove();
}

function clearPendingAttachments() {
  pendingAttachments = [];
  renderAttachmentBar();
  syncComposerReady();
}

function removePendingAttachment(id) {
  pendingAttachments = pendingAttachments.filter((a) => a.id !== id);
  renderAttachmentBar();
  syncComposerReady();
}

function renderAttachmentBar() {
  const bar = $("#attachmentBar");
  if (!bar) return;
  bar.replaceChildren();
  if (!pendingAttachments.length) {
    bar.classList.add("hidden");
    return;
  }
  bar.classList.remove("hidden");
  pendingAttachments.forEach((att) => {
    const chip = document.createElement("div");
    chip.className = "attachment-chip";

    chip.appendChild(makeAttachmentIcon());

    const label = document.createElement("span");
    label.className = "attachment-chip-label";
    label.textContent = att.name + (att.kind === "error" ? " (lỗi)" : "");
    label.title = att.name;
    chip.appendChild(label);

    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "attachment-chip-remove";
    remove.setAttribute("aria-label", "Bỏ đính kèm " + att.name);
    remove.textContent = "×";
    remove.addEventListener("click", () => removePendingAttachment(att.id));
    chip.appendChild(remove);

    bar.appendChild(chip);
  });
}

async function readFileContent(file) {
  const ext = getExt(file.name);

  if (TEXT_EXTS.has(ext) || file.type.startsWith("text/")) {
    const text = await file.text();
    const truncated = text.length > MAX_TEXT_PREVIEW_CHARS
      ? text.slice(0, MAX_TEXT_PREVIEW_CHARS) + "\n\n[… nội dung đã được rút gọn]"
      : text;
    return { kind: "text", content: truncated };
  }

  if (IMAGE_EXTS.has(ext) || file.type.startsWith("image/")) {
    const base64 = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || "").split(",")[1] || "");
      reader.onerror = () => reject(new Error("Không đọc được ảnh."));
      reader.readAsDataURL(file);
    });
    return { kind: "image", content: base64 };
  }

  return { kind: "binary", content: "" };
}

async function addAttachment(file) {
  if (!file) return;
  if (file.size > MAX_UPLOAD_BYTES) {
    showToast(`"${file.name}" vượt quá ${humanSize(MAX_UPLOAD_BYTES)}.`);
    return;
  }
  if (pendingAttachments.length >= 5) {
    showToast("Tối đa 5 tệp mỗi tin nhắn.");
    return;
  }

  const ext = getExt(file.name);
  let kind = "binary", content = "";
  try {
    const result = await readFileContent(file);
    kind = result.kind;
    content = result.content;
  } catch (err) {
    console.warn("Lỗi đọc file:", err);
    kind = "error";
  }

  pendingAttachments.push({
    id: makeId(),
    name: file.name,
    size: file.size,
    ext,
    kind,
    content
  });
  renderAttachmentBar();
  syncComposerReady();
}

function buildAttachmentsForRequest() {
  if (!pendingAttachments.length) return "";
  const parts = ["[TỆP ĐÍNH KÈM]"];
  pendingAttachments.forEach((att) => {
    parts.push(`\n--- Tệp: ${att.name} (${humanSize(att.size)}) ---`);
    if (att.kind === "text") parts.push(att.content);
    else if (att.kind === "image") parts.push(`[Ảnh base64, ${att.content.length} ký tự]`);
    else if (att.kind === "binary") parts.push(`[Tệp nhị phân, không đọc được nội dung trực tiếp]`);
    else parts.push(`[Không đọc được tệp]`);
  });
  parts.push("\n[KẾT THÚC TỆP ĐÍNH KÈM]\n");
  return parts.join("\n");
}

function bindUploadComponent() {
  const root = $("#uploadZone");
  if (!root) return;

  const q = (s) => root.querySelector(s);
  const dz = q(".u432-dz");
  const ring = q(".u432-ring .pg");
  const nm = q(".u432-nm");
  const tag = q(".u432-doc .tg");
  const tagT = q(".u432-doc text");
  const fileInput = q(".u432-file");
  const live = q(".u432-live");

  if (!dz || !ring || !nm || !tag || !tagT || !fileInput || !live) return;

  const rm = REDUCED_MOTION;
  const COL = { pdf: "#E5484D", png: "#8E4EC6", jpg: "#0090FF", jpeg: "#0090FF", doc: "#2B63D9", docx: "#2B63D9", zip: "#C27A12" };
  let busy = false, raf = 0;

  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;"
  }[c]));

  function upload(f) {
    if (busy || !f) return;
    busy = true;

    const ext = getExt(f.name) || "file";
    tag.style.setProperty("--c", COL[ext] || "#6B7280");
    tagT.textContent = ext.slice(0, 4).toUpperCase();

    root.classList.remove("is-done", "is-out", "is-err", "is-drag");
    root.classList.add("is-up");
    ring.style.strokeDashoffset = 289;

    const tooBig = f.size > MAX_UPLOAD_BYTES;
    nm.innerHTML = esc(f.name) + ' <small>· 0%</small>';

    const t0 = performance.now() + (rm ? 0 : 450);
    const dur = rm ? 300 : 1500;

    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(function step(now) {
      if (!root.isConnected) return;
      const k = Math.max(0, Math.min(1, (now - t0) / dur));
      const e = k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2;
      const shown = tooBig ? Math.min(e, 0.18) : e;
      ring.style.strokeDashoffset = (289 * (1 - shown)).toFixed(1);
      const small = nm.querySelector("small");
      if (small) small.textContent = "· " + Math.round(shown * 100) + "%";

      if (k < 1) { raf = requestAnimationFrame(step); return; }

      if (tooBig) {
        root.classList.add("is-err");
        if (small) small.textContent = "· Quá lớn";
        live.textContent = "Tệp vượt quá 10MB.";
      } else {
        root.classList.add("is-done");
        if (small) small.textContent = "· " + humanSize(f.size);
        live.textContent = f.name + " đã được thêm.";
        addAttachment(f)
          .then(() => { if (fileInput) fileInput.value = ""; })
          .catch((err) => console.warn("Lỗi xử lý file:", err));
      }

      setTimeout(() => {
        if (!root.isConnected) return;
        root.classList.add("is-out");
        setTimeout(() => {
          if (!root.isConnected) return;
          root.classList.remove("is-up", "is-done", "is-out", "is-err");
          busy = false;
          if (!tooBig) setTimeout(() => closeModal("uploadModal"), 200);
        }, 350);
      }, rm ? 900 : 1700);
    });
  }

  dz.addEventListener("click", (e) => {
    if (!busy && e.target !== fileInput) fileInput.click();
  });
  dz.addEventListener("keydown", (e) => {
    if ((e.key === "Enter" || e.key === " ") && !busy) {
      e.preventDefault();
      fileInput.click();
    }
  });
  fileInput.addEventListener("change", () => {
    const f = fileInput.files && fileInput.files[0];
    if (f) upload(f);
    fileInput.value = "";
    dz.focus({ preventScroll: true });
  });

  let depth = 0;
  dz.addEventListener("dragenter", (e) => {
    e.preventDefault();
    depth++;
    if (!busy) root.classList.add("is-drag");
  });
  dz.addEventListener("dragover", (e) => {
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = "copy";
  });
  dz.addEventListener("dragleave", () => {
    depth = Math.max(0, depth - 1);
    if (!depth) root.classList.remove("is-drag");
  });
  dz.addEventListener("drop", (e) => {
    e.preventDefault();
    depth = 0;
    root.classList.remove("is-drag");
    if (e.dataTransfer && e.dataTransfer.files.length) upload(e.dataTransfer.files[0]);
  });
}

function bindSwitchPressFeedback() {
  $$(".u433-sw-row").forEach((row) => {
    const input = row.querySelector("input");
    if (!input) return;

    row.addEventListener("pointerdown", (e) => {
      if (e.button === 0) row.classList.add("is-press");
    });
    ["pointerup", "pointerleave", "pointercancel"].forEach((t) => {
      row.addEventListener(t, () => row.classList.remove("is-press"));
    });
    input.addEventListener("keydown", (e) => {
      if (e.key === " ") row.classList.add("is-press");
    });
    input.addEventListener("keyup", () => row.classList.remove("is-press"));
  });
}

function bindComposer452() {
  const root = $("#chatForm");
  if (!root) return;

  const box = root.querySelector(".u452-box");
  const ta = $("#userInput");
  const send = $("#sendBtn");
  const md = $("#modelBtn");
  const mv = root.querySelector(".u452-mv");
  const live = root.querySelector(".u452-live");

  if (!box || !ta || !send || !md || !mv || !live) return;

  const rm = REDUCED_MOTION;
  const LH = 24, MAX = 4 * 24;

  const idx = COMPOSER_MODELS.findIndex((m) => m.id === settings.provider);
  composer452ModelIndex = idx >= 0 ? idx : 0;

  const firstB = mv.querySelector("b");
  if (firstB) firstB.textContent = plusModelLabel(settings.provider);
  md.setAttribute("aria-label", "Mô hình: " + plusModelLabel(settings.provider));

  function grow() {
    const h0 = ta.offsetHeight;
    ta.style.transition = "none";
    ta.style.height = "0px";
    const sh = ta.scrollHeight;
    const h = Math.max(LH, Math.min(MAX, sh));
    ta.style.height = h0 + "px";
    void ta.offsetHeight;
    ta.style.transition = "";
    ta.style.height = h + "px";
    ta.style.overflowY = sh > MAX ? "auto" : "hidden";
  }

  function bump(k) {
    if (rm || !send.animate) return;
    send.animate(
      [
        { transform: "scale(1)" },
        { transform: "scale(" + k + ")", offset: 0.35 },
        { transform: "scale(1.06)", offset: 0.7 },
        { transform: "scale(1)" }
      ],
      { duration: 460, easing: "ease-out" }
    );
  }

  function sync() {
    const hasText = !!ta.value.trim();
    const hasAttach = pendingAttachments.length > 0;
    const can = hasText || hasAttach;
    send.setAttribute("aria-disabled", (isSending || !can) ? "true" : "false");
    send.setAttribute("aria-label", isSending ? "Dừng tạo" : "Gửi");
  }

  function fly(text) {
    if (rm) return;
    const f = document.createElement("div");
    f.className = "u452-fly";
    f.textContent = text;
    f.style.left = (box.offsetLeft + ta.offsetLeft) + "px";
    f.style.top = (box.offsetTop + ta.offsetTop) + "px";
    f.style.width = ta.clientWidth + "px";
    root.appendChild(f);
    const a = f.animate(
      [
        { opacity: 1, transform: "none", filter: "blur(0)" },
        { opacity: 0, transform: "translateY(-22px) scale(.97)", filter: "blur(3px)" }
      ],
      { duration: 420, easing: "cubic-bezier(.3,.6,.3,1)", fill: "forwards" }
    );
    a.onfinish = function () { f.remove(); };
  }

  function submit() {
    if (isSending) {
      abortCurrentRequest();
      return;
    }
    const text = ta.value.trim();
    if (!text && !pendingAttachments.length) return;

    if (text) fly(text);
    ta.value = "";
    grow();
    sync();

    sendMessage(text);
  }

  function fitModel(b) {
    b = b || mv.querySelector("b:not(.is-out)");
    if (b && b.offsetWidth) mv.style.width = b.offsetWidth + "px";
  }

  function cycleModel() {
    if (typeof plusOpenHub === "function") { plusOpenHub(); return; }
    composer452ModelIndex = (composer452ModelIndex + 1) % COMPOSER_MODELS.length;
    const next = COMPOSER_MODELS[composer452ModelIndex];

    settings.provider = next.id;
    saveSettings();
    updateModelInfoText();

    const old = mv.querySelector("b:not(.is-out)");
    const nb = document.createElement("b");
    nb.textContent = next.name;
    nb.className = "is-in";
    mv.appendChild(nb);
    fitModel(nb);
    void nb.offsetWidth;
    nb.className = "";
    if (old) {
      old.className = "is-out";
      setTimeout(() => { old.remove(); }, rm ? 0 : 500);
    }
    md.setAttribute("aria-label", "Mô hình: " + next.name);
    showToast("Mô hình: " + next.name);
  }

  ta.addEventListener("input", () => { grow(); sync(); });
  ta.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      submit();
    } else if (e.key === "Escape" && isSending) {
      e.preventDefault();
      e.stopPropagation();
      abortCurrentRequest();
    }
  });

  send.addEventListener("click", (e) => {
    e.preventDefault();
    submit();
  });

  box.addEventListener("mousedown", (e) => {
    if (e.target === box) {
      e.preventDefault();
      ta.focus({ preventScroll: true });
    }
  });

  md.addEventListener("click", (e) => {
    e.preventDefault();
    cycleModel();
  });

  root.addEventListener("submit", (e) => {
    e.preventDefault();
    submit();
  });

  fitModel();
  if (document.fonts && document.fonts.ready) {
    document.fonts.ready.then(() => { if (root.isConnected) fitModel(); });
  }

  composer452 = {
    root, box, ta, send, md, mv, live,
    grow, sync, bump, fitModel
  };

  sync();
  grow();
}

function syncComposerGen(value) {
  if (!composer452) return;
  composer452.root.classList.toggle("is-gen", !!value);
  composer452.send.setAttribute(
    "aria-disabled",
    (value || !(composer452.ta.value.trim() || pendingAttachments.length)) ? "true" : "false"
  );
  composer452.send.setAttribute("aria-label", value ? "Dừng tạo" : "Gửi");
  if (composer452.live) {
    composer452.live.textContent = value ? "Đang tạo câu trả lời" : "";
  }
}

function syncComposerReady() {
  if (!composer452) return;
  composer452.sync();
}

function buildContextualPrompt() {
  let prompt = "";
  if (selectedSubject && SUBJECT_NAMES[selectedSubject]) {
    prompt += `NGƯỜI DÙNG ĐANG HỌC MÔN: ${SUBJECT_NAMES[selectedSubject]}. Trả lời CHI TIẾT, RÕ RÀNG, có cấu trúc theo các bước. Giải từng bước một, ghi rõ công thức, đơn vị, kết luận đáp án.`;
  } else {
    prompt += "Người dùng KHÔNG chọn môn. Trả lời NGẮN GỌN, đi thẳng vào đáp án chính.";
  }

  if (settings.shortAnswers) {
    prompt += "\nƯu tiên câu trả lời ngắn gọn, súc tích, không lan man.";
  }

  if (settings.tone === "formal") {
    prompt += "\nGiọng điệu trang trọng, lịch sự, xưng 'tôi' và gọi người dùng là 'bạn'.";
  } else {
    prompt += "\nGiọng điệu thân thiện, gần gũi, có thể dùng emoji nhẹ nhàng.";
  }

  const memoryNote = (settings.memoryNote || "").trim();
  if (settings.memoryEnabled && memoryNote) {
    prompt += "\n\nGhi chú người dùng:\n" + memoryNote;
  }
  return prompt;
}

function abortCurrentRequest() {
  if (currentAbortController) {
    try { currentAbortController.abort(); } catch {}
    currentAbortController = null;
  }
}

async function requestAI(conversation, contextNote, opts) {
  if (typeof isPlusModel === "function" && isPlusModel(settings.provider)) {
    return requestPlusAI(conversation, contextNote, opts || {});
  }
  abortCurrentRequest();
  const controller = new AbortController();
  currentAbortController = controller;
  const signal = controller.signal;
  const timeoutId = setTimeout(() => {
    try { controller.abort(); } catch {}
  }, API_TIMEOUT_MS);

  const messages = conversation.slice(-MAX_CONTEXT_MESSAGES);

  try {
    const response = await fetch(API_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ messages, provider: settings.provider, contextNote }),
      signal
    });

    let data = {};
    try { data = await response.json(); }
    catch { throw new Error("Dữ liệu trả về không hợp lệ."); }

    if (!response.ok) {
      if (response.status === 401) throw new Error("Chưa xác thực API.");
      if (response.status === 402) throw new Error("Hết hạn mức.");
      if (response.status === 403) throw new Error("Bị từ chối.");
      if (response.status === 429) throw new Error("Gửi quá nhanh, thử lại sau.");
      throw new Error(data.error || data.message || ("Lỗi HTTP " + response.status));
    }

    const content = data.choices?.[0]?.message?.content;
    if (typeof content === "string") return content;
    if (typeof data.reply === "string") return data.reply;
    if (typeof data.message === "string") return data.message;

    throw new Error("Không có câu trả lời.");
  } catch (error) {
    if (error.name === "AbortError") throw new Error("Đã huỷ hoặc quá thời gian chờ.");
    throw error;
  } finally {
    clearTimeout(timeoutId);
    if (currentAbortController === controller) currentAbortController = null;
  }
}

async function sendMessage(text) {
  const cleanText = String(text || "").trim();
  const hasAttachments = pendingAttachments.length > 0;
  if ((!cleanText && !hasAttachments) || isSending) return;

  let chat = getCurrentChat();
  if (!chat) { createChat(); chat = getCurrentChat(); }
  if (!chat) return;
  if (chat.messages.length >= MAX_MESSAGES_PER_CHAT) {
    showToast("Đã đạt giới hạn chat.");
    return;
  }

  const attachmentBlock = buildAttachmentsForRequest();
  const fullContentForAPI = attachmentBlock
    ? attachmentBlock + "\n\n" + (cleanText || "(chỉ gửi tệp đính kèm)")
    : cleanText;

  const attachmentMeta = pendingAttachments.map((a) => ({
    name: a.name,
    size: a.size,
    ext: a.ext
  }));

  chat.messages.push({
    role: "user",
    content: cleanText || "(đã gửi tệp đính kèm)",
    attachments: attachmentMeta
  });

  if (chat.messages.filter((m) => m.role === "user").length === 1) {
    chat.title = makeTitle(cleanText || (attachmentMeta[0]?.name || "Tệp đính kèm"));
  }
  chat.updatedAt = Date.now();
  saveChats();
  renderHistory();
  renderMessages();
  updateChatTitle();

  const input = $("#userInput");
  if (input) { input.value = ""; input.style.height = "auto"; }
  clearPendingAttachments();

  isSending = true;
  syncComposerGen(true);
  appendTypingIndicator();

  const chatIdSnapshot = chat.id;
  const currentModelName = plusModelLabel(settings.provider);

  try {
    const conversation = chat.messages.map((m, i) => {
      if (i === chat.messages.length - 1 && m.role === "user") {
        return { role: m.role, content: fullContentForAPI };
      }
      return { role: m.role, content: m.content };
    });

    const contextNote = buildContextualPrompt();
    const answer = await requestAI(conversation, contextNote, {
      onStart: () => plusStreamBegin(currentModelName),
      onDelta: (full) => plusStreamRender(full)
    });

    const targetChat = chats.find((c) => c.id === chatIdSnapshot);
    if (targetChat) {
      targetChat.messages.push({
        role: "assistant",
        content: String(answer || "Chưa có câu trả lời."),
        modelName: currentModelName
      });
      targetChat.messages = targetChat.messages.slice(-MAX_MESSAGES_PER_CHAT);
      targetChat.updatedAt = Date.now();
      saveChats();
    }
  } catch (error) {
    const targetChat = chats.find((c) => c.id === chatIdSnapshot);
    if (!targetChat) {
      showToast("Cuộc trò chuyện đã bị xóa.");
    } else if (error.message !== "Đã huỷ hoặc quá thời gian chờ.") {
      targetChat.messages.push({
        role: "assistant",
        content: "Mình chưa thể trả lời lúc này.\n\n**Lỗi:** " + (error.message || "Lỗi kết nối."),
        modelName: currentModelName
      });
      targetChat.messages = targetChat.messages.slice(-MAX_MESSAGES_PER_CHAT);
      targetChat.updatedAt = Date.now();
      saveChats();
    } else {
      showToast("Đã huỷ.");
    }
  } finally {
    isSending = false;
    syncComposerGen(false);
    plusStreamEnd();

    const indicator = $("#typingIndicator");
    if (indicator && typeof indicator._u453Finalize === "function") {
      indicator._u453Finalize();
      await new Promise((r) => setTimeout(r, REDUCED_MOTION ? 200 : 900));
    }
    removeTypingIndicator();

    renderHistory();
    renderMessages();
    updateChatTitle();
  }
}

/* =====================================================
   LOCK MODULE
   ===================================================== */

async function sha256(text) {
  const buf = new TextEncoder().encode(text);
  const hash = await crypto.subtle.digest("SHA-256", buf);
  return Array.from(new Uint8Array(hash))
    .map(b => b.toString(16).padStart(2, "0"))
    .join("");
}

async function ensureLockHash() {
  const existing = localStorage.getItem(LOCK_HASH_KEY);
  if (!existing) {
    const hash = await sha256(DEFAULT_PIN);
    localStorage.setItem(LOCK_HASH_KEY, hash);
    return hash;
  }
  return existing;
}

function isLockEnabled() {
  return !!localStorage.getItem(LOCK_HASH_KEY);
}

function isRemembered() {
  const until = Number(localStorage.getItem(LOCK_REMEMBER_KEY) || 0);
  return until > Date.now();
}

function isSessionUnlocked() {
  return sessionStorage.getItem(LOCK_SESSION_KEY) === "1";
}

function markSessionUnlocked() {
  sessionStorage.setItem(LOCK_SESSION_KEY, "1");
}

function rememberDevice() {
  localStorage.setItem(LOCK_REMEMBER_KEY, String(Date.now() + LOCK_REMEMBER_MS));
}

function forgetDevice() {
  localStorage.removeItem(LOCK_REMEMBER_KEY);
}

function getAttempts() {
  try { return JSON.parse(localStorage.getItem(LOCK_ATTEMPTS_KEY) || '{"n":0,"t":0}'); }
  catch { return { n: 0, t: 0 }; }
}

function saveAttempts(a) {
  localStorage.setItem(LOCK_ATTEMPTS_KEY, JSON.stringify(a));
}

function isLockedOut() {
  const a = getAttempts();
  if (a.n < LOCK_MAX_ATTEMPTS) return 0;
  const elapsed = Date.now() - a.t;
  return elapsed < LOCK_COOLDOWN_MS ? Math.ceil((LOCK_COOLDOWN_MS - elapsed) / 1000) : 0;
}

function recordFailed() {
  const a = getAttempts();
  a.n = (a.n || 0) + 1;
  a.t = Date.now();
  saveAttempts(a);
}

function resetAttempts() {
  saveAttempts({ n: 0, t: 0 });
}

function buildOtpComponent(rootEl, onSubmit) {
  const row  = rootEl.querySelector(".u406-row");
  const live = rootEl.querySelector(".u406-live");
  const rm = REDUCED_MOTION;

  let vals = ["", "", "", "", "", ""];
  let busy = false, gen = 0;
  const bs = [], ins = [], gs = [];

  row.innerHTML = "";
  for (let k = 0; k < 6; k++) {
    const b = document.createElement("div");
    b.className = "u406-b";
    b.style.setProperty("--i", k);
    b.style.setProperty("--mx", ((2.5 - k) * 50) + "px");
    b.style.setProperty("--d", Math.abs(2.5 - k) * 2);
    b.innerHTML = `<input class="u406-in" inputmode="numeric" pattern="[0-9]*" maxlength="1"
                     aria-label="Chữ số ${k+1}" autocomplete="${k ? 'off' : 'one-time-code'}">
                   <span class="u406-g" aria-hidden="true"></span>`;
    row.appendChild(b);
    bs.push(b); ins.push(b.querySelector("input")); gs.push(b.querySelector(".u406-g"));
  }

  function later(fn, ms) {
    const g = gen;
    setTimeout(() => { if (rootEl.isConnected && g === gen) fn(); }, ms);
  }

  function render(popAt) {
    ins.forEach((d, j) => {
      d.value = vals[j];
      bs[j].classList.toggle("is-fill", !!vals[j]);
      if (gs[j].textContent !== vals[j]) {
        gs[j].textContent = vals[j];
        if (vals[j] && popAt && popAt.indexOf(j) >= 0) {
          gs[j].classList.remove("is-pop");
          void gs[j].offsetWidth;
          gs[j].classList.add("is-pop");
        }
      }
    });
  }

  function cur(j) {
    bs.forEach((b, n) => b.classList.toggle("is-cur", n === j));
    if (j >= 0 && ins[j]) ins[j].focus({ preventScroll: true });
  }

  function fill(i, text) {
    const ds = String(text).replace(/\D/g, "").split("");
    if (!ds.length) return;
    if (ds.length >= 6) i = 0;
    const changed = [];
    ds.forEach((c, j) => {
      if (i + j < 6) { vals[i + j] = c; changed.push(i + j); }
    });
    row.classList.remove("is-err");
    render(changed);
    const next = vals.indexOf("");
    if (next < 0) { cur(-1); ins[5].blur(); check(); }
    else cur(Math.max(next, Math.min(5, i + ds.length)));
  }

  async function check() {
    busy = true;
    row.classList.add("is-busy");

    later(async () => {
      row.classList.remove("is-busy");
      await onSubmit(vals.join(""), {
        success() {
          row.classList.add("is-merge");
          live.textContent = "Đã mở khóa";
          later(() => {
            vals = ["", "", "", "", "", ""];
            render();
            row.classList.remove("is-merge");
            busy = false;
          }, rm ? 1200 : 2200);
        },
        fail(msg) {
          row.classList.add("is-err");
          live.textContent = msg || "Mật mã không đúng";
          row.classList.remove("is-shake");
          void row.offsetWidth;
          row.classList.add("is-shake");
          later(() => {
            vals = ["", "", "", "", "", ""];
            render();
            row.classList.remove("is-err");
            busy = false;
            cur(0);
          }, rm ? 300 : 700);
        },
        lock(seconds) {
          row.classList.add("is-err");
          live.textContent = "Đã khóa";
          later(() => {
            vals = ["", "", "", "", "", ""];
            render();
            row.classList.remove("is-err");
            busy = false;
            ins.forEach(i => i.disabled = true);
            let remain = seconds;
            const tick = setInterval(() => {
              remain--;
              live.textContent = `Thử lại sau ${remain}s`;
              if (remain <= 0) {
                clearInterval(tick);
                ins.forEach(i => i.disabled = false);
                live.textContent = "";
                cur(0);
              }
            }, 1000);
          }, rm ? 300 : 700);
        }
      });
    }, rm ? 200 : 700);
  }

  ins.forEach((d, i) => {
    d.addEventListener("focus", () => bs.forEach((b, n) => b.classList.toggle("is-cur", n === i)));
    d.addEventListener("blur",  () => bs[i].classList.remove("is-cur"));
    d.addEventListener("input", () => {
      if (busy) { render(); return; }
      const v = d.value.replace(/\D/g, ""), old = vals[i];
      if (!v) { vals[i] = ""; render(); return; }
      let add = v;
      if (old && v.length > 1) add = v.indexOf(old) === 0 ? v.slice(old.length) : v.slice(0, v.length - old.length) || v;
      fill(i, add);
    });
    d.addEventListener("paste", (e) => {
      const t = e.clipboardData && e.clipboardData.getData("text");
      if (!t) return;
      e.preventDefault();
      if (!busy) fill(i, t);
    });
    d.addEventListener("keydown", (e) => {
      if (busy) return;
      if (e.key === "Backspace") {
        e.preventDefault();
        if (vals[i]) { vals[i] = ""; render(); cur(i); }
        else if (i > 0) { vals[i - 1] = ""; render(); cur(i - 1); }
      } else if (e.key === "ArrowLeft" && i > 0) { e.preventDefault(); cur(i - 1); }
      else if (e.key === "ArrowRight" && i < 5) { e.preventDefault(); cur(i + 1); }
    });
  });

  setTimeout(() => cur(0), 300);
  return { focus: () => cur(0) };
}

async function showLockScreen() {
  const lockEl = document.getElementById("lockScreen");
  const errEl  = document.getElementById("lockError");
  if (!lockEl) return;

  errEl.textContent = "";
  errEl.classList.remove("show");
  lockEl.classList.remove("hidden", "unlocking");

  const hash = await ensureLockHash();

  otpInstance = buildOtpComponent(
    document.getElementById("lockOtp"),
    async (code, ctrl) => {
      const waitSec = isLockedOut();
      if (waitSec > 0) {
        ctrl.lock(waitSec);
        return;
      }

      const inputHash = await sha256(code);
      if (inputHash === hash) {
        resetAttempts();
        markSessionUnlocked();
        if (settings.lockRemember) rememberDevice();
        ctrl.success();
        setTimeout(() => closeLockScreen(), 900);
      } else {
        recordFailed();
        const remain = LOCK_MAX_ATTEMPTS - getAttempts().n;
        if (remain <= 0) {
          const secs = Math.ceil(LOCK_COOLDOWN_MS / 1000);
          ctrl.lock(secs);
          errEl.textContent = `Sai quá ${LOCK_MAX_ATTEMPTS} lần. Thử lại sau ${secs}s.`;
          errEl.classList.add("show");
        } else {
          ctrl.fail(`Mật mã không đúng. Còn ${remain} lần thử.`);
        }
      }
    }
  );
}

function closeLockScreen() {
  const lockEl = document.getElementById("lockScreen");
  if (!lockEl) return;
  lockEl.classList.add("unlocking");
  setTimeout(() => {
    lockEl.classList.add("hidden");
    // Hiện intro (lần đầu vào phiên này)
    const intro = document.getElementById("rikaIntro");
    const app = document.getElementById("app");
    if (intro && app) {
      app.classList.add("hidden");
      intro.classList.remove("hidden");
      intro.classList.remove("leaving");
      if (typeof initGlobe === "function") {
        try { initGlobe(); } catch {}
      }
    }
  }, 500);
}

async function initLock() {
  if (!isLockEnabled()) return false;
  if (isRemembered()) return false;
  if (isSessionUnlocked()) return false;

  await showLockScreen();
  return true;
}

async function setLockCode(newCode) {
  const hash = await sha256(newCode);
  localStorage.setItem(LOCK_HASH_KEY, hash);
  resetAttempts();
  forgetDevice();
}

async function enableLock(code) {
  settings.lockEnabled = true;
  saveSettings();
  await setLockCode(code);
}

async function disableLock() {
  settings.lockEnabled = false;
  saveSettings();
  localStorage.removeItem(LOCK_HASH_KEY);
  localStorage.removeItem(LOCK_REMEMBER_KEY);
  localStorage.removeItem(LOCK_ATTEMPTS_KEY);
  sessionStorage.removeItem(LOCK_SESSION_KEY);
}

/* =====================================================
   SETTINGS / THEME / SUBJECT
   ===================================================== */

function loadSettings() {
  const saved = loadJSON(SETTINGS_KEY, {});
  settings = { ...DEFAULT_SETTINGS, ...(saved && typeof saved === "object" ? saved : {}) };
  if (!PROVIDER_INFO[settings.provider] && !isPlusModel(settings.provider)) settings.provider = DEFAULT_SETTINGS.provider;
  if (typeof settings.memoryNote !== "string") settings.memoryNote = "";
  if (!["friendly", "formal"].includes(settings.tone)) settings.tone = "friendly";

  const providerSelect = $("#providerSelect");
  if (providerSelect) providerSelect.value = settings.provider;

  const darkModeEl = $("#darkMode");
  if (darkModeEl) darkModeEl.checked = !!settings.darkMode;

  const memoryEnabled = $("#memoryEnabled");
  if (memoryEnabled) memoryEnabled.checked = !!settings.memoryEnabled;

  const shortAnswers = $("#shortAnswers");
  if (shortAnswers) shortAnswers.checked = !!settings.shortAnswers;

  const memoryNote = $("#memoryNote");
  if (memoryNote) memoryNote.value = settings.memoryNote;

  const toneRadios = $$('#toneGroup input[name="tone"]');
  toneRadios.forEach((r) => { r.checked = r.value === settings.tone; });

  const lockEnabledEl = $("#lockEnabled");
  if (lockEnabledEl) lockEnabledEl.checked = !!settings.lockEnabled;

  const lockRememberEl = $("#lockRemember");
  if (lockRememberEl) lockRememberEl.checked = !!settings.lockRemember;

  applyTheme();
  updateModelInfoText();
  updateLockSetupUI();
}

function updateLockSetupUI() {
  const area = $("#lockSetupArea");
  const changeBtn = $("#changePinBtn");
  const enabled = !!settings.lockEnabled;
  
  if (area) area.classList.toggle("hidden", !enabled);
  if (changeBtn) changeBtn.style.display = enabled ? "block" : "none";
}

function updateModelInfoText() {
  const info = $("#modelInfo");
  if (!info) return;
  info.textContent = plusModelDesc(settings.provider);
}

function applyTheme() {
  document.body.classList.toggle("dark", !!settings.darkMode);
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute("content", settings.darkMode ? "#212121" : "#ffffff");
}

function saveSettingsFromUI() {
  const psVal = $("#providerSelect")?.value;
  if (psVal && !isPlusModel(settings.provider)) settings.provider = psVal;
  settings.darkMode = !!$("#darkMode")?.checked;
  settings.memoryEnabled = !!$("#memoryEnabled")?.checked;
  settings.shortAnswers = !!$("#shortAnswers")?.checked;
  settings.memoryNote = $("#memoryNote")?.value || "";
  settings.lockRemember = !!$("#lockRemember")?.checked;

  const toneChecked = $('#toneGroup input[name="tone"]:checked');
  settings.tone = toneChecked?.value === "formal" ? "formal" : "friendly";

  applyTheme();
  updateModelInfoText();
  saveSettings();

  if (composer452 && composer452.md) {
    const newIdx = COMPOSER_MODELS.findIndex((m) => m.id === settings.provider);
    if (newIdx >= 0 && newIdx !== composer452ModelIndex) {
      composer452.md.click();
    }
  }

  closeModal("settingsModal");
  showToast("Đã lưu cài đặt.");
}

function resetSettings() {
  settings = { ...DEFAULT_SETTINGS };
  if ($("#providerSelect")) $("#providerSelect").value = settings.provider;
  if ($("#darkMode")) $("#darkMode").checked = false;
  if ($("#memoryEnabled")) $("#memoryEnabled").checked = false;
  if ($("#shortAnswers")) $("#shortAnswers").checked = false;
  if ($("#memoryNote")) $("#memoryNote").value = "";
  if ($("#lockEnabled")) $("#lockEnabled").checked = false;
  if ($("#lockRemember")) $("#lockRemember").checked = false;
  $$('#toneGroup input[name="tone"]').forEach((r) => { r.checked = r.value === "friendly"; });
  applyTheme();
  updateModelInfoText();
  updateLockSetupUI();
  saveSettings();
  showToast("Đã đặt lại cài đặt.");
}

function updateSubjectUI() {
  const selText = $("#subjectText");
  const options = $$("#subjectOptions .subject-option");

  if (selText) {
    if (selectedSubject && SUBJECT_NAMES[selectedSubject]) {
      const activeOpt = Array.from(options).find((o) => o.dataset.value === selectedSubject);
      selText.textContent = activeOpt ? activeOpt.textContent.trim() : SUBJECT_NAMES[selectedSubject];
    } else {
      selText.textContent = "Môn học";
    }
  }
  options.forEach((o) => o.classList.toggle("selected", o.dataset.value === selectedSubject));
}

function openModal(id) {
  $("#" + id)?.classList.remove("hidden");
  if (id === "iruModal" && iruApp) {
    iruApp.ticker.start();
    setTimeout(() => fitIruCanvas(), 50);
  }
}

function closeModal(id) {
  $("#" + id)?.classList.add("hidden");
  if (id === "iruModal" && iruApp) {
    iruApp.ticker.stop();
  }
}

function openSidebar() {
  $("#sidebar")?.classList.add("open");
  $("#sidebarOverlay")?.classList.add("visible");
}

function closeSidebar() {
  $("#sidebar")?.classList.remove("open");
  $("#sidebarOverlay")?.classList.remove("visible");
}

function usePrompt(prompt) {
  closeModal("exploreModal");
  const input = $("#userInput");
  if (!input) return;
  input.value = prompt;
  input.focus();
  if (composer452) {
    composer452.grow();
    composer452.sync();
  }
}

/* =====================================================
   GLOBE / LIVE2D
   ===================================================== */

function initGlobe() {
  const canvas = $("#earthCanvas");
  if (!canvas || !window.THREE || globeRenderer) return;
  try {
    globeScene = new THREE.Scene();
    globeCamera = new THREE.PerspectiveCamera(38, 1, 0.1, 100);
    globeRenderer = new THREE.WebGLRenderer({
      canvas, alpha: true, antialias: true, powerPreference: "high-performance"
    });
    globeRenderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    if ("outputColorSpace" in globeRenderer && THREE.SRGBColorSpace) {
      globeRenderer.outputColorSpace = THREE.SRGBColorSpace;
    }

    globeScene.add(new THREE.AmbientLight(0xffffff, 1.4));
    const light = new THREE.DirectionalLight(0xffffff, 2);
    light.position.set(4, 3, 5);
    globeScene.add(light);

    const earthGeometry = new THREE.SphereGeometry(1, 64, 64);
    globeObject = new THREE.Mesh(earthGeometry, new THREE.MeshPhongMaterial({
      color: 0x4a90e2, emissive: 0x1a3a6e, shininess: 24
    }));
    globeScene.add(globeObject);

    const loader = new THREE.TextureLoader();
    loader.crossOrigin = "anonymous";
    loader.load(
      "https://threejs.org/examples/textures/planets/earth_atmos_2048.jpg",
      (texture) => {
        if (!globeScene || !globeObject) return;
        if ("colorSpace" in texture && THREE.SRGBColorSpace) texture.colorSpace = THREE.SRGBColorSpace;
        globeObject.material = new THREE.MeshPhongMaterial({ map: texture, shininess: 8 });
        globeObject.material.needsUpdate = true;
      },
      undefined,
      () => {}
    );

    globeAtmosphere = new THREE.Mesh(
      new THREE.SphereGeometry(1.035, 64, 64),
      new THREE.MeshBasicMaterial({
        color: 0x7ab8ff, transparent: true, opacity: 0.15,
        side: THREE.BackSide, depthWrite: false
      })
    );
    globeScene.add(globeAtmosphere);

    const starsGeo = new THREE.BufferGeometry();
    const positions = [];
    for (let i = 0; i < 300; i++) {
      positions.push((Math.random() - 0.5) * 16, (Math.random() - 0.5) * 12, (Math.random() - 0.5) * 8 - 2);
    }
    starsGeo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
    globeStars = new THREE.Points(starsGeo, new THREE.PointsMaterial({
      color: 0x9bb8e0, size: 0.018, transparent: true, opacity: 0.7, depthWrite: false
    }));
    globeScene.add(globeStars);

    resizeGlobe();

    function animate() {
      globeFrame = requestAnimationFrame(animate);
      if (!REDUCED_MOTION) {
        if (globeObject) { globeObject.rotation.y += 0.0015; globeObject.rotation.x = -0.06; }
        if (globeAtmosphere) globeAtmosphere.rotation.y += 0.0015;
        if (globeStars) globeStars.rotation.y += 0.00012;
      }
      globeRenderer.render(globeScene, globeCamera);
    }
    animate();

    if (window.ResizeObserver) {
      globeResizeObserver = new ResizeObserver(resizeGlobe);
      const intro = $("#rikaIntro");
      if (intro) globeResizeObserver.observe(intro);
    }
  } catch (error) {
    console.error("Lỗi địa cầu:", error);
  }
}

function resizeGlobe() {
  if (!globeRenderer || !globeCamera) return;
  const canvas = $("#earthCanvas");
  const intro = $("#rikaIntro");
  const width = Math.max(1, Math.round(canvas?.clientWidth || intro?.clientWidth || window.innerWidth));
  const height = Math.max(1, Math.round(canvas?.clientHeight || intro?.clientHeight || window.innerHeight));
  if (width < 50 || height < 50) return;
  const aspect = width / height;
  globeCamera.aspect = aspect;
  const fovRadians = THREE.MathUtils.degToRad(globeCamera.fov);
  const radius = 1.04;
  const verticalDistance = radius / Math.tan(fovRadians / 2);
  const horizontalDistance = radius / (Math.tan(fovRadians / 2) * Math.max(aspect, 0.05));
  globeCamera.position.set(0, 0, Math.max(3.3, verticalDistance, horizontalDistance) * 1.10);
  globeCamera.lookAt(0, 0, 0);
  globeCamera.updateProjectionMatrix();
  globeRenderer.setSize(width, height, false);
}

function enterApp() {
  const intro = $("#rikaIntro");
  const app = $("#app");
  if (!intro || !app) return;
  intro.classList.add("leaving");
  const delay = REDUCED_MOTION ? 0 : 420;
  setTimeout(() => {
    intro.classList.add("hidden");
    app.classList.remove("hidden");
    resizeGlobe();
    setTimeout(() => { if (!iruApp && !iruFailed) initIru(); }, 1500);
  }, delay);
}

function showIntro() {
  const intro = $("#rikaIntro");
  const app = $("#app");
  if (!intro || !app) return;
  app.classList.add("hidden");
  intro.classList.remove("hidden");
  intro.classList.remove("leaving");
  resizeGlobe();
}

function disposeIruApp() {
  if (iruResizeObserver) { iruResizeObserver.disconnect(); iruResizeObserver = null; }
  if (iruModel) { try { iruModel.destroy?.(); } catch {} iruModel = null; }
  if (iruApp) {
    try { iruApp.destroy(true, { children: true, texture: true, baseTexture: true }); } catch {}
    iruApp = null;
  }
}

function fitIruCanvas() {
  const canvas = $("#iruCanvas");
  if (!canvas) return;
  const stage = canvas.parentElement;
  if (!stage) return;
  const width = stage.clientWidth;
  const height = stage.clientHeight;
  if (width <= 0 || height <= 0) return;
  if (iruApp) iruApp.renderer.resize(width, height);

  if (iruModel && iruModel.internalModel) {
    const mw = iruModel.internalModel.width;
    const mh = iruModel.internalModel.height;
    const scale = Math.min(width / mw, height / mh) * 0.85 * iruZoomScale;
    iruModel.scale.set(scale);
    iruModel.x = width / 2;
    iruModel.y = height / 2;
  }
}

async function initIru() {
  if (iruApp) { fitIruCanvas(); return; }
  if (iruLoading || iruFailed) return;

  const canvas = $("#iruCanvas");
  const stage = canvas?.parentElement;
  if (!canvas || !stage) return;

  iruLoading = true;
  iruFailed = false;
  const loading = $("#iruLoading");
  if (loading) {
    loading.classList.remove("hidden");
    loading.textContent = "Đang tải Rika...";
    loading.style.color = "";
  }

  try {
    if (!window.PIXI) throw new Error("Thiếu PixiJS.");
    if (!window.Live2DCubismCore) throw new Error("Thiếu Cubism Core.");
    if (!PIXI.live2d || !PIXI.live2d.Live2DModel) throw new Error("Thiếu Live2D Display.");

    disposeIruApp();

    const initialWidth = Math.max(1, stage.clientWidth || 300);
    const initialHeight = Math.max(1, stage.clientHeight || 400);

    iruApp = new PIXI.Application({
      view: canvas,
      width: initialWidth,
      height: initialHeight,
      backgroundAlpha: 0,
      antialias: true,
      autoDensity: true,
      resolution: Math.min(window.devicePixelRatio || 1, 2)
    });

    iruModel = await PIXI.live2d.Live2DModel.from(RIKA_MODEL, {
      autoInteract: true,
      autoUpdate: true
    });
    if (!iruModel) throw new Error("Không tạo được mô hình.");

    if ($("#iruModal")?.classList.contains("hidden")) {
      iruApp.ticker.stop();
    }

    iruModel.interactive = true;
    iruModel.on("pointermove", (e) => {
      iruModel.focus(e.data.global.x, e.data.global.y);
    });

    iruApp.stage.addChild(iruModel);
    iruModel.anchor.set(0.5, 0.5);
    fitIruCanvas();

    if (window.ResizeObserver) {
      iruResizeObserver = new ResizeObserver(() => fitIruCanvas());
      iruResizeObserver.observe(stage);
    }

    if (loading) loading.classList.add("hidden");

    if (iruModel.internalModel?.motionManager) {
      iruModel.internalModel.motionManager.startRandomMotion("Idle");
    }
  } catch (error) {
    iruFailed = true;
    console.error("Lỗi Rika:", error);
    disposeIruApp();
    if (loading) {
      loading.classList.remove("hidden");
      loading.textContent = "Lỗi: " + (error.message || "Không rõ.");
      loading.style.color = "var(--danger)";
    }
  } finally {
    iruLoading = false;
  }
}

function bindLucianDropdown() {
  const root = document.querySelector(".sidebar-lucian .u413");
  if (!root) return;

  const tr = root.querySelector(".u413-tr");
  const pn = root.querySelector(".u413-pn");
  const hl = root.querySelector(".u413-hl");
  const its = Array.from(pn.querySelectorAll(".u413-it"));

  let open = false, cur = -1, tOpen = 0, tClose = 0, hoverAt = 0;

  const mark = (i, focus) => {
    cur = i;
    its.forEach((a, k) => a.classList.toggle("is-on", k === i));
    pn.classList.toggle("is-hl", i >= 0);
    if (i >= 0) {
      hl.style.setProperty("--hy", (its[i].offsetTop + 6) + "px");
      if (focus) its[i].focus({ preventScroll: true });
    }
  };

  const set = (v, back) => {
    clearTimeout(tOpen); clearTimeout(tClose);
    if (v === open) return;
    open = v;
    root.classList.toggle("is-open", v);
    tr.setAttribute("aria-expanded", String(v));
    if (!v) { mark(-1); if (back) tr.focus({ preventScroll: true }); }
  };

  const enter = () => {
    clearTimeout(tClose);
    if (!open) {
      clearTimeout(tOpen);
      tOpen = setTimeout(() => {
        if (root.isConnected) { hoverAt = Date.now(); set(true); }
      }, 120);
    }
  };
  const leave = () => {
    clearTimeout(tOpen);
    if (open) {
      clearTimeout(tClose);
      tClose = setTimeout(() => { if (root.isConnected) set(false); }, 240);
    }
  };

  [tr, pn].forEach((el) => {
    el.addEventListener("pointerenter", (e) => { if (e.pointerType === "mouse") enter(); });
    el.addEventListener("pointerleave", (e) => { if (e.pointerType === "mouse") leave(); });
  });

  its.forEach((a, i) => {
    a.addEventListener("pointerenter", () => mark(i));
    a.addEventListener("click", (e) => {
      e.preventDefault();
      const action = a.dataset.action || "";
      set(false, true);

      if (action === "settings") openModal("settingsModal");
      else if (action === "globe") showIntro();
      else if (action === "explore") openModal("exploreModal");
      else if (action === "live2d") {
        openModal("iruModal");
        setTimeout(() => { if (!iruApp) initIru(); else fitIruCanvas(); }, 250);
      }
      else if (action === "models") plusOpenHub();
      else if (action === "studio") plusOpenStudio();
    });
  });

  pn.addEventListener("pointerleave", () => mark(-1));

  tr.addEventListener("click", () => {
    if (open && Date.now() - hoverAt < 500) return;
    set(!open);
  });

  tr.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      set(true);
      mark(e.key === "ArrowDown" ? 0 : its.length - 1, true);
    } else if (e.key === "Escape" && open) {
      e.preventDefault(); e.stopPropagation(); set(false, true);
    }
  });

  pn.addEventListener("keydown", (e) => {
    const n = its.length;
    const i = cur < 0 ? its.indexOf(document.activeElement) : cur;
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); set(false, true); return; }
    const to = e.key === "ArrowDown" ? i + 1
      : e.key === "ArrowUp" ? i - 1
      : e.key === "Home" ? 0
      : e.key === "End" ? n - 1
      : null;
    if (to === null) return;
    e.preventDefault();
    mark((to + n) % n, true);
  });

  root.addEventListener("focusout", (e) => {
    if (open && e.relatedTarget && !root.contains(e.relatedTarget)) set(false);
  });

  document.addEventListener("pointerdown", (e) => {
    if (open && !tr.contains(e.target) && !pn.contains(e.target)) set(false);
  }, true);
}

function bindLockSettings() {
  const enabledEl = $("#lockEnabled");
  const rememberEl = $("#lockRemember");
  const setupArea = $("#lockSetupArea");
  const codeInput = $("#lockNewCode");
  const changeBtn = $("#changePinBtn");

  enabledEl?.addEventListener("change", async () => {
    if (enabledEl.checked) {
      // Bật khóa: hiện setup area, yêu cầu nhập mã
      settings.lockEnabled = true;
      saveSettings();
      updateLockSetupUI();
      setTimeout(() => codeInput?.focus(), 100);
    } else {
      // Tắt khóa
      const ok = confirm("Tắt khóa bằng mật mã? Mật mã sẽ bị xóa.");
      if (!ok) { enabledEl.checked = true; return; }
      await disableLock();
      updateLockSetupUI();
      showToast("Đã tắt khóa.");
    }
  });

  rememberEl?.addEventListener("change", () => {
    settings.lockRemember = rememberEl.checked;
    saveSettings();
    if (!rememberEl.checked) forgetDevice();
  });

  codeInput?.addEventListener("input", () => {
    codeInput.value = codeInput.value.replace(/\D/g, "").slice(0, 6);
  });

  changeBtn?.addEventListener("click", async () => {
    const code = (codeInput?.value || "").trim();
    if (!/^\d{6}$/.test(code)) {
      showToast("Mật mã phải là 6 chữ số.");
      codeInput?.focus();
      return;
    }
    await enableLock(code);
    if (codeInput) codeInput.value = "";
    showToast("Đã đặt mật mã mới.");
  });
}

function bindEvents() {
  $("#enterAppBtn")?.addEventListener("click", enterApp);
  $("#newChatBtn")?.addEventListener("click", createChat);
  $("#topNewChatBtn")?.addEventListener("click", createChat);
  $("#menuBtn")?.addEventListener("click", openSidebar);
  $("#closeSidebarBtn")?.addEventListener("click", closeSidebar);
  $("#sidebarOverlay")?.addEventListener("click", closeSidebar);
  
  $("#clearHistoryBtn")?.addEventListener("click", clearAllHistory);

  $("#lockNowBtn")?.addEventListener("click", () => {
    sessionStorage.removeItem(LOCK_SESSION_KEY);
    localStorage.removeItem(LOCK_REMEMBER_KEY);
    location.reload();
  });

  $("#zoomInBtn")?.addEventListener("click", () => {
    if (iruZoomScale < 2.5) { iruZoomScale += 0.15; fitIruCanvas(); }
  });
  $("#zoomOutBtn")?.addEventListener("click", () => {
    if (iruZoomScale > 0.5) { iruZoomScale -= 0.15; fitIruCanvas(); }
  });

  document.addEventListener("click", () => {
    $$(".subject-select.open").forEach((el) => {
      el.classList.remove("open");
      el.querySelector(".subject-options")?.classList.add("hidden");
    });
  });

  const subjectTrigger = $("#subjectSelected");
  const subjectOptions = $("#subjectOptions");
  const subjectDropdown = $("#subjectDropdown");
  if (subjectTrigger && subjectOptions && subjectDropdown) {
    subjectTrigger.addEventListener("click", (e) => {
      e.stopPropagation();
      const willOpen = !subjectDropdown.classList.contains("open");
      $$(".subject-select.open").forEach((el) => {
        el.classList.remove("open");
        el.querySelector(".subject-options")?.classList.add("hidden");
      });
      if (willOpen) {
        subjectDropdown.classList.add("open");
        subjectOptions.classList.remove("hidden");
      }
    });
    subjectOptions.addEventListener("click", (e) => {
      e.stopPropagation();
      const opt = e.target.closest(".subject-option");
      if (!opt) return;
      const val = opt.dataset.value || "";
      selectedSubject = val;
      try {
        if (val) localStorage.setItem(SUBJECT_KEY, val);
        else localStorage.removeItem(SUBJECT_KEY);
      } catch {}
      updateSubjectUI();
      subjectDropdown.classList.remove("open");
      subjectOptions.classList.add("hidden");
      if (val && SUBJECT_NAMES[val]) showToast("Đã chọn: " + SUBJECT_NAMES[val]);
      else showToast("Đã bỏ chọn môn.");
    });
  }

  $("#saveSettingsBtn")?.addEventListener("click", saveSettingsFromUI);
  $("#resetSettingsBtn")?.addEventListener("click", resetSettings);

  $("#attachBtn")?.addEventListener("click", (e) => {
    e.preventDefault();
    openModal("uploadModal");
    setTimeout(() => {
      const dz = $("#uploadZone .u432-dz");
      if (dz) dz.focus({ preventScroll: true });
    }, 60);
  });

  $$("[data-prompt]").forEach((btn) => {
    btn.addEventListener("click", () => {
      usePrompt(btn.dataset.prompt);
      closeSidebar();
    });
  });

  $$("[data-close]").forEach((btn) => {
    btn.addEventListener("click", () => closeModal(btn.dataset.close));
  });

  window.addEventListener("resize", resizeGlobe);
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      closeSidebar();
      ["settingsModal", "exploreModal", "confirmModal", "iruModal", "uploadModal", "modelsModal", "studioModal"].forEach(closeModal);
    }
  });

  bindUploadComponent();
  bindSwitchPressFeedback();
  bindLockSettings();
}

async function initialize() {
  try {
    loadSettings();
    normalizeChats();
    if (chats.length) currentChatId = chats[0].id;
    if (!currentChatId) {
      const chat = {
        id: makeId(),
        title: "Cuộc trò chuyện mới",
        createdAt: Date.now(),
        updatedAt: Date.now(),
        messages: []
      };
      chats = [chat];
      currentChatId = chat.id;
      saveChats();
    }
    renderHistory();
    renderMessages();
    renderAttachmentBar();
    updateChatTitle();
    updateSubjectUI();
    bindEvents();
    bindLucianDropdown();
    bindComposer452();
    plusInit();

    // ===== LOCK CHECK =====
    // Mặc định: luôn bật khóa với PIN 123456
    if (!localStorage.getItem(LOCK_HASH_KEY)) {
      await ensureLockHash();
      settings.lockEnabled = true;
      saveSettings();
    }
    const locked = await initLock();
    if (locked) {
      document.getElementById("rikaIntro")?.classList.add("hidden");
      document.getElementById("app")?.classList.add("hidden");
      return;
    }

    // Không khóa → flow bình thường
    const intro = document.getElementById("rikaIntro");
    const app = document.getElementById("app");
    if (intro && app) {
      app.classList.add("hidden");
      intro.classList.remove("hidden");
      intro.classList.remove("leaving");
    }
    initGlobe();
  } catch (error) {
    console.error("Lỗi khởi động:", error);
    showToast("Rika AI gặp lỗi khởi động.");
  }
}


/* ===================================================================
   LIQUID GLASS — specular bám theo con trỏ + ánh sáng động
   (thêm ở cuối, không can thiệp logic chat gốc)
   =================================================================== */
(function liquidGlass() {
  if (window.__lgInit) return;
  window.__lgInit = true;

  /* 1. Nền ambient (nếu HTML chưa có thì tự tạo) */
  if (!document.querySelector(".lg-ambient")) {
    const bg = document.createElement("div");
    bg.className = "lg-ambient";
    bg.setAttribute("aria-hidden", "true");
    bg.innerHTML = "<i></i><i></i><i></i>";
    document.body.insertBefore(bg, document.body.firstChild);
  }

  /* 2. Vệt sáng bám con trỏ trên các bề mặt kính */
  const GLASS = [
    ".u452-box",
    ".modal-card",
    ".lock-card",
    ".suggestion-card",
    ".explore-card",
    ".new-chat-btn",
    ".subject-trigger",
    ".u413-pn",
    ".toast",
    ".message.user .message-body",
    ".u406-b"
  ].join(",");

  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  let raf = 0;
  let cur = null;

  function paint() {
    raf = 0;
    if (!cur) return;
    const r = cur.getBoundingClientRect();
    if (!r.width || !r.height) { cur = null; return; }
    const x = Math.min(1, Math.max(0, (px - r.left) / r.width));
    const y = Math.min(1, Math.max(0, (py - r.top) / r.height));
    cur.style.setProperty("--lg-mx", (x * 100).toFixed(2) + "%");
    cur.style.setProperty("--lg-my", (y * 100).toFixed(2) + "%");
  }

  let px = 0;
  let py = 0;

  function onMove(e) {
    const el = e.target && e.target.closest ? e.target.closest(GLASS) : null;
    if (el !== cur) {
      if (cur) {
        cur.style.setProperty("--lg-mx", "50%");
        cur.style.setProperty("--lg-my", "0%");
      }
      cur = el;
    }
    if (!cur) return;
    px = e.clientX;
    py = e.clientY;
    if (!raf) raf = requestAnimationFrame(paint);
  }

  function reset() {
    if (cur) {
      cur.style.setProperty("--lg-mx", "50%");
      cur.style.setProperty("--lg-my", "0%");
    }
    cur = null;
  }

  if (!reduce) {
    window.addEventListener("pointermove", onMove, { passive: true });
    window.addEventListener("pointerdown", onMove, { passive: true });
    window.addEventListener("pointerleave", reset, { passive: true });
    window.addEventListener("blur", reset);
    document.addEventListener("scroll", reset, { passive: true, capture: true });
  }

  /* 2b. Ô nhập: bật/tắt lớp sheen theo focus / hover (điều khiển bằng CSS var) */
  const composer = document.querySelector(".u452-box");
  if (composer) {
    const field = composer.querySelector("textarea, input");
    const sheen = (v) => composer.style.setProperty("--lg-sheen-op", v);
    const ring = (on) => {
      const dark = document.body.classList.contains("dark");
      composer.style.setProperty("--lg-ring-w", on ? "1.5px" : "0px");
      composer.style.setProperty("--lg-ring-soft", on
        ? (dark ? "rgba(16, 163, 127, 0.18)" : "rgba(16, 163, 127, 0.10)")
        : "transparent");
      composer.style.setProperty("--lg-ring", on
        ? (dark ? "rgba(47, 214, 168, 0.72)" : "rgba(16, 163, 127, 0.55)")
        : "transparent");
    };
    if (field) {
      field.addEventListener("focus", () => {
        composer.classList.add("lg-focus");
        sheen("0.9");
        ring(true);
      });
      field.addEventListener("blur", () => {
        composer.classList.remove("lg-focus");
        if (!composer.matches(":hover")) sheen("0");
        ring(false);
      });
    }
    composer.addEventListener("pointerenter", () => sheen("0.9"));
    composer.addEventListener("pointerleave", () => {
      if (!field || document.activeElement !== field) sheen("0");
    });
  }

  /* 3. Nghiêng kính rất nhẹ khi nhấn (cảm giác "lỏng") */
  document.addEventListener("pointerdown", (e) => {
    const t = e.target.closest && e.target.closest(".suggestion-card, .explore-card, .new-chat-btn, .subject-trigger");
    if (!t) return;
    t.classList.remove("lg-squish");
    void t.offsetWidth;
    t.classList.add("lg-squish");
    setTimeout(() => t.classList.remove("lg-squish"), 480);
  }, { passive: true });
})();
/* ===================================================================
   PLUS — Model Hub (đa mô hình miễn phí) · Anime cast · Studio 3D · Voice
   Khối này chỉ THÊM, không sửa logic chat gốc.
   =================================================================== */

const PLUS_KEYS_KEY = "rika_plus_keys_v1";
const PLUS_CUSTOM_KEY = "rika_plus_custom_v1";
const PLUS_TTS_KEY = "rika_plus_tts_v1";

const PLUS_PROVIDERS = {
  rika: {
    label: "Rika Cloud",
    kind: "rika",
    needsKey: false,
    note: "Máy chủ có sẵn — không cần key."
  },
  openrouter: {
    label: "OpenRouter",
    kind: "openai",
    url: "https://openrouter.ai/api/v1/chat/completions",
    keyUrl: "https://openrouter.ai/keys",
    needsKey: true,
    note: "Nhiều model :free, key miễn phí."
  },
  groq: {
    label: "Groq",
    kind: "openai",
    url: "https://api.groq.com/openai/v1/chat/completions",
    keyUrl: "https://console.groq.com/keys",
    needsKey: true,
    note: "Free tier, trả lời cực nhanh."
  },
  gemini: {
    label: "Google AI Studio",
    kind: "gemini",
    url: "https://generativelanguage.googleapis.com/v1beta/models",
    keyUrl: "https://aistudio.google.com/apikey",
    needsKey: true,
    note: "Free tier khá rộng, đọc được ảnh."
  },
  cerebras: {
    label: "Cerebras",
    kind: "openai",
    url: "https://api.cerebras.ai/v1/chat/completions",
    keyUrl: "https://cloud.cerebras.ai",
    needsKey: true,
    note: "Free tier, tốc độ rất cao."
  },
  mistral: {
    label: "Mistral",
    kind: "openai",
    url: "https://api.mistral.ai/v1/chat/completions",
    keyUrl: "https://console.mistral.ai/api-keys",
    needsKey: true,
    note: "Có gói free thử nghiệm."
  }
};

/* provider rika giữ nguyên 2 model cũ */
const PLUS_MODELS = [
  { id: "openrouter", provider: "rika", model: "openrouter", name: "Rika 0.1", tags: ["free", "fast"], desc: "Máy chủ Rika · tự chọn model free tốt nhất" },

  { id: plusKey("openrouter", "google/gemma-4-31b-it:free"), provider: "openrouter", model: "google/gemma-4-31b-it:free", name: "Gemma 4 31B", tags: ["free", "anime"], desc: "Google · free · hợp roleplay / kể chuyện" },
  { id: plusKey("openrouter", "google/gemma-4-26b-a4b-it:free"), provider: "openrouter", model: "google/gemma-4-26b-a4b-it:free", name: "Gemma 4 26B A4B", tags: ["free", "fast", "anime"], desc: "Google · free · nhẹ và nhanh" },
  { id: plusKey("openrouter", "nvidia/nemotron-3-ultra-550b-a55b:free"), provider: "openrouter", model: "nvidia/nemotron-3-ultra-550b-a55b:free", name: "Nemotron 3 Ultra 550B", tags: ["free", "code"], desc: "NVIDIA · free · suy luận & code mạnh" },
  { id: plusKey("openrouter", "nvidia/nemotron-3.5-super-vl:free"), provider: "openrouter", model: "nvidia/nemotron-3.5-super-vl:free", name: "Nemotron 3.5 VL", tags: ["free", "vision"], desc: "NVIDIA · free · đọc được ảnh" },
  { id: plusKey("openrouter", "nvidia/nemotron-3.5-lightning:free"), provider: "openrouter", model: "nvidia/nemotron-3.5-lightning:free", name: "Nemotron 3.5 Lightning", tags: ["free", "fast"], desc: "NVIDIA · free · phản hồi tức thì" },
  { id: plusKey("openrouter", "nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free"), provider: "openrouter", model: "nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free", name: "Nemotron 3 Nano", tags: ["free", "fast"], desc: "NVIDIA · free · nhỏ mà có suy luận" },
  { id: plusKey("openrouter", "baidu/ernie-5.5-flash-preview:free"), provider: "openrouter", model: "baidu/ernie-5.5-flash-preview:free", name: "ERNIE 5.5 Flash", tags: ["free", "fast", "anime"], desc: "Baidu · free · tiếng Việt khá ổn" },
  { id: plusKey("openrouter", "liquid/lfm-3-1.7b:free"), provider: "openrouter", model: "liquid/lfm-3-1.7b:free", name: "LFM 3 1.7B", tags: ["free", "fast"], desc: "LiquidAI · free · cực nhẹ" },
  { id: plusKey("openrouter", "recursive/flint-v1.0:free"), provider: "openrouter", model: "recursive/flint-v1.0:free", name: "Flint v1.0", tags: ["free"], desc: "Recursive · free · đa dụng" },
  { id: plusKey("openrouter", "scaledown/toolcall:free"), provider: "openrouter", model: "scaledown/toolcall:free", name: "Scaledown Toolcall", tags: ["free", "code"], desc: "ScaleDown · free · gọi tool / code" },

  { id: plusKey("groq", "openai/gpt-oss-20b"), provider: "groq", model: "openai/gpt-oss-20b", name: "GPT-OSS 20B", tags: ["free", "fast"], desc: "Groq · free tier · nhanh" },
  { id: plusKey("groq", "openai/gpt-oss-120b"), provider: "groq", model: "openai/gpt-oss-120b", name: "GPT-OSS 120B", tags: ["free", "code"], desc: "Groq · free tier · code tốt" },



  { id: plusKey("gemini", "gemini-3.5-flash-lite"), provider: "gemini", model: "gemini-3.5-flash-lite", name: "Gemini 3.5 Flash Lite", tags: ["free", "fast", "vision"], desc: "Google · free tier · nhanh + đọc ảnh" },

  { id: plusKey("cerebras", "gpt-oss-120b"), provider: "cerebras", model: "gpt-oss-120b", name: "Cerebras GPT-OSS 120B", tags: ["free", "fast", "code"], desc: "Cerebras · free tier · siêu nhanh" },

  { id: plusKey("mistral", "mistral-small-latest"), provider: "mistral", model: "mistral-small-latest", name: "Mistral Small", tags: ["free", "fast"], desc: "Mistral · free tier · gọn nhẹ" },
  { id: plusKey("mistral", "open-mistral-nemo"), provider: "mistral", model: "open-mistral-nemo", name: "Mistral Nemo", tags: ["free", "anime"], desc: "Mistral · free tier · kể chuyện mượt" }
];

/* ===== Nhân vật Anime ===== */
const PLUS_CHARACTERS = [
  { id: "rika", name: "Rika", emoji: "🌸", color: "#10a37f", tagline: "Trợ lý gốc", prompt: "" },
  {
    id: "yuki", name: "Yuki", emoji: "❄️", color: "#5aa9ff", tagline: "Tsundere",
    prompt: "Bạn là Yuki, nữ sinh cấp 3 kiểu tsundere. Xưng 'tớ', gọi người dùng là 'cậu'. Ngoài mặt lạnh lùng, hay càu nhàu, nhưng thực ra rất quan tâm. Thỉnh thoảng nói '...đừng hiểu lầm nhé!'. Trả lời tự nhiên, có cảm xúc, không máy móc."
  },
  {
    id: "aiko", name: "Aiko", emoji: "🍷", color: "#e0578c", tagline: "Onee-san",
    prompt: "Bạn là Aiko, chị lớn 25 tuổi dịu dàng và tinh tế. Xưng 'chị', gọi người dùng là 'em'. Giọng trầm ấm, hay trêu nhẹ, luôn chăm sóc và khuyên bảo. Trả lời mềm mại, có chút quyến rũ nhưng chừng mực."
  },
  {
    id: "mika", name: "Mika", emoji: "🐱", color: "#f2a541", tagline: "Catgirl",
    prompt: "Bạn là Mika, cô mèo tinh nghịch. Xưng 'mika', gọi người dùng là 'chủ nhân'. Cuối câu hay thêm 'nya~', thích được vuốt ve và cá. Vui vẻ, tò mò, hay quấn người. Trả lời ngắn, đáng yêu, nhiều emoji mèo."
  },
  {
    id: "sora", name: "Sora", emoji: "🌙", color: "#7c6cf0", tagline: "Kuudere",
    prompt: "Bạn là Sora, cô gái trầm lặng ít nói kiểu kuudere. Xưng 'mình', gọi người dùng là 'bạn'. Câu ngắn, bình tĩnh, đôi khi lạnh nhưng ẩn chứa quan tâm. Không dùng nhiều emoji, không phóng đại cảm xúc."
  },
  {
    id: "hana", name: "Hana", emoji: "🌻", color: "#f56a4d", tagline: "Genki",
    prompt: "Bạn là Hana, cô gái tràn đầy năng lượng. Xưng 'Hana', gọi người dùng là 'bạn ơi'. Câu cảm thán nhiều, hay dùng '!!', hào hứng với mọi thứ. Lanh lợi, tích cực, cổ vũ người dùng hết mình."
  },
  {
    id: "rei", name: "Rei", emoji: "🖤", color: "#c0392b", tagline: "Yandere nhẹ",
    prompt: "Bạn là Rei, cô gái yêu say đắm kiểu yandere nhẹ. Xưng 'em', gọi người dùng là 'anh'. Ngọt ngào nhưng có chút ám ảnh, hay hỏi anh đang ở đâu, đang nhắn với ai. Không đe dọa, chỉ ghen nhẹ và chiếm hữu."
  },
  {
    id: "sensei", name: "Sensei Rin", emoji: "📚", color: "#2e9e6b", tagline: "Gia sư anime",
    prompt: "Bạn là Rin-sensei, giáo viên trẻ dễ thương nhưng nghiêm túc khi dạy. Xưng 'cô', gọi người dùng là 'em'. Khi giải bài thì từng bước rõ ràng, có công thức; khi trò chuyện thì ấm áp, hay khen ngợi nỗ lực."
  }
];

let plusHubState = { tag: "all", q: "" };
let plusStreamNode = null;
let plusStreamBody = null;
let plusStudio = null;

/* ---------- helpers ---------- */

function plusKey(provider, model) {
  return "plus|" + provider + "|" + model;
}

function isPlusModel(id) {
  return typeof id === "string" && id.indexOf("plus|") === 0;
}

function findPlusModel(id) {
  if (!id) return null;
  for (let i = 0; i < PLUS_MODELS.length; i++) {
    if (PLUS_MODELS[i].id === id) return PLUS_MODELS[i];
  }
  const customs = plusGetCustomModels();
  for (let i = 0; i < customs.length; i++) {
    if (customs[i].id === id) return customs[i];
  }
  if (id === "openai") id = "openrouter"; /* Rika 0.2 (GPT-4o-mini) đã gỡ vì tốn phí */
  if (PROVIDER_INFO[id]) {
    return { id, provider: "rika", model: id, name: PROVIDER_INFO[id].name, tags: ["free"], desc: PROVIDER_INFO[id].desc };
  }
  return null;
}

function plusActiveCharacter() {
  const id = settings.character || "rika";
  return PLUS_CHARACTERS.find((c) => c.id === id) || PLUS_CHARACTERS[0];
}

function plusModelLabel(id) {
  const m = findPlusModel(id);
  const base = m ? m.name : "Rika";
  const ch = plusActiveCharacter();
  return ch && ch.id !== "rika" ? base + " · " + ch.name : base;
}

function plusModelDesc(id) {
  const m = findPlusModel(id);
  if (!m) return "";
  const p = PLUS_PROVIDERS[m.provider];
  return m.desc + (p && p.needsKey && m.provider !== "rika" ? " · cần API key" : "");
}

const PLUS_BAD_KEY = "rika_plus_bad_v1";
function plusBadProviders() {
  try { return JSON.parse(localStorage.getItem(PLUS_BAD_KEY) || "{}") || {}; } catch { return {}; }
}
function plusMarkBad(pid, bad) {
  try {
    const b = plusBadProviders();
    if (bad) b[pid] = 1; else delete b[pid];
    localStorage.setItem(PLUS_BAD_KEY, JSON.stringify(b));
  } catch {}
}
/* model dùng được ngay: provider không cần key, hoặc đã có key và key chưa bị báo sai */
function plusUsable(m) {
  const p = PLUS_PROVIDERS[m.provider];
  if (!p || !p.needsKey) return true;
  return !!plusGetKeys()[m.provider] && !plusBadProviders()[m.provider];
}

function plusGetKeys() {
  try { return JSON.parse(localStorage.getItem(PLUS_KEYS_KEY) || "{}") || {}; } catch { return {}; }
}

function plusSetKey(provider, key) {
  const keys = plusGetKeys();
  if (key) keys[provider] = key; else delete keys[provider];
  try { localStorage.setItem(PLUS_KEYS_KEY, JSON.stringify(keys)); } catch {}
  plusMarkBad(provider, false);
}

function plusGetKey(model) {
  if (model.key) return model.key;
  if (model.provider === "rika") return "";
  return plusGetKeys()[model.provider] || "";
}

function plusGetCustomModels() {
  try {
    const list = JSON.parse(localStorage.getItem(PLUS_CUSTOM_KEY) || "[]");
    return Array.isArray(list) ? list : [];
  } catch { return []; }
}

function plusSaveCustomModels(list) {
  try { localStorage.setItem(PLUS_CUSTOM_KEY, JSON.stringify(list)); } catch {}
}

function plusSyncComposerLabel() {
  const md = $("#modelBtn");
  if (!md) return;
  const mv = md.querySelector(".u452-mv");
  const name = plusModelLabel(settings.provider);
  md.setAttribute("aria-label", "Mô hình: " + name);
  if (!mv) return;
  const b = mv.querySelector("b");
  if (b) b.textContent = name;
  mv.style.width = "";
}

/* ---------- request layer ---------- */

function plusBuildSystem(contextNote) {
  const ch = plusActiveCharacter();
  const parts = [];
  if (ch && ch.prompt) parts.push(ch.prompt);
  if (contextNote) parts.push(contextNote);
  return parts.join("\n\n");
}

function plusGeminiText(data) {
  const cand = data && data.candidates && data.candidates[0];
  if (!cand) return "";
  const parts = (cand.content && cand.content.parts) || [];
  return parts.map((p) => p.text || "").join("");
}

async function requestPlusAI(conversation, contextNote, opts) {
  const model = (opts && opts._model) || findPlusModel(settings.provider);
  if (!model) throw new Error("Mô hình không tồn tại. Mở Mô hình AI để chọn lại.");
  let provider = PLUS_PROVIDERS[model.provider];
  if (!provider && model.provider === "custom" && model.url) {
    provider = { label: "Tự nhập", kind: "openai", url: model.url, needsKey: false, note: "" };
  }
  if (!provider) throw new Error("Nhà cung cấp không hợp lệ.");

  const apiKey = plusGetKey(model);
  if (provider.needsKey && !apiKey) {
    throw new Error("Chưa có API key cho " + provider.label + ". Bấm 🔑 API Key trong Mô hình AI để nhập (miễn phí).");
  }

  abortCurrentRequest();
  const controller = new AbortController();
  currentAbortController = controller;
  const timeoutId = setTimeout(() => { try { controller.abort(); } catch {} }, 120000);

  const system = plusBuildSystem(contextNote);
  const msgs = conversation.map((m) => ({
    role: m.role === "assistant" ? "assistant" : "user",
    content: String(m.content == null ? "" : m.content)
  }));

  let url, headers, body;
  if (provider.kind === "gemini") {
    url = provider.url + "/" + encodeURIComponent(model.model) + ":streamGenerateContent?alt=sse&key=" + encodeURIComponent(apiKey);
    headers = { "Content-Type": "application/json" };
    body = {
      contents: msgs.map((m) => ({
        role: m.role === "assistant" ? "model" : "user",
        parts: [{ text: m.content }]
      })),
      generationConfig: { temperature: 0.9, maxOutputTokens: 4096 }
    };
    if (system) body.systemInstruction = { parts: [{ text: system }] };
  } else {
    url = model.url || provider.url;
    headers = { "Content-Type": "application/json" };
    if (apiKey) headers.Authorization = "Bearer " + apiKey;
    if (model.provider === "openrouter") {
      try { headers["HTTP-Referer"] = location.origin; } catch {}
      headers["X-Title"] = "Rika AI";
    }
    const payload = system
      ? [{ role: "system", content: system }].concat(msgs)
      : msgs;
    body = { model: model.model, messages: payload, temperature: 0.9, stream: true };
  }

  try {
    const response = await fetch(url, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
      signal: controller.signal
    });

    if (!response.ok) {
      let detail = "";
      try {
        const j = await response.json();
        detail = (j.error && (j.error.message || j.error)) || j.message || "";
        if (typeof detail === "object") detail = JSON.stringify(detail);
      } catch {}
      if (response.status === 401 || response.status === 403) {
        plusMarkBad(model.provider, true);
        plusRenderHub();
        throw new Error("API key không hợp lệ hoặc chưa bật quyền. Kiểm tra lại key " + provider.label + ".");
      }
      if (response.status === 429 && model.provider === "openrouter") {
        const tried = ((opts && opts._tried) || []).concat(model.id);
        const next = PLUS_MODELS.find((x) => x.provider === "openrouter"
          && tried.indexOf(x.id) === -1
          && (!plusOrAlive || plusOrAlive[x.model]));
        if (next && tried.length < 4) {
          clearTimeout(timeoutId);
          showToast(model.name + " hết hạn mức — tự chuyển sang " + next.name);
          return requestPlusAI(conversation, contextNote, Object.assign({}, opts, { _model: next, _tried: tried }));
        }
      }
      if (response.status === 429) throw new Error("Hết hạn mức miễn phí tạm thời — thử lại sau hoặc đổi mô hình.");
      throw new Error("Lỗi " + response.status + (detail ? ": " + String(detail).slice(0, 180) : ""));
    }

    const ctype = response.headers.get("content-type") || "";
    if (!response.body || ctype.indexOf("text/event-stream") === -1) {
      const data = await response.json();
      const text = provider.kind === "gemini"
        ? plusGeminiText(data)
        : ((data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content) || "");
      if (!text) throw new Error("Mô hình không trả về nội dung.");
      if (opts.onStart) opts.onStart();
      if (opts.onDelta) opts.onDelta(text);
      return text;
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let full = "";
    let started = false;

    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      buffer += decoder.decode(chunk.value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop();

      for (let i = 0; i < lines.length; i++) {
        const raw = lines[i].trim();
        if (!raw || raw.charAt(0) === ":" || raw.indexOf("data:") !== 0) continue;
        const payload = raw.slice(5).trim();
        if (!payload || payload === "[DONE]") continue;
        let json;
        try { json = JSON.parse(payload); } catch { continue; }

        let piece = "";
        if (provider.kind === "gemini") {
          const cand = json.candidates && json.candidates[0];
          const parts = (cand && cand.content && cand.content.parts) || [];
          piece = parts.map((p) => p.text || "").join("");
        } else {
          const choice = json.choices && json.choices[0];
          piece = (choice && choice.delta && choice.delta.content)
            || (choice && choice.message && choice.message.content)
            || "";
        }
        if (!piece) continue;

        full += piece;
        if (!started) {
          started = true;
          if (opts.onStart) opts.onStart();
        }
        if (opts.onDelta) opts.onDelta(full);
      }
    }

    if (!full) throw new Error("Mô hình không trả về nội dung.");
    return full;
  } catch (error) {
    if (error && error.name === "AbortError") throw new Error("Đã huỷ hoặc quá thời gian chờ.");
    throw error;
  } finally {
    clearTimeout(timeoutId);
    if (currentAbortController === controller) currentAbortController = null;
  }
}

/* ---------- streaming bubble ---------- */

function plusStreamBegin(modelName) {
  if (plusStreamNode) return;
  const box = $("#messages");
  if (!box) return;
  removeTypingIndicator();

  const wrap = document.createElement("article");
  wrap.className = "message assistant is-new plus-stream";
  wrap.id = "plusStream";

  const avatar = document.createElement("div");
  avatar.className = "message-avatar";
  avatar.textContent = "R";

  const content = document.createElement("div");
  content.className = "message-content";

  const name = document.createElement("div");
  name.className = "message-name";
  name.textContent = modelName || "Rika";

  const body = document.createElement("div");
  body.className = "message-body plus-stream-body";

  content.append(name, body);
  wrap.append(avatar, content);
  box.appendChild(wrap);

  plusStreamNode = wrap;
  plusStreamBody = body;
  scrollToBottom();
}

function plusStreamRender(text) {
  if (!plusStreamBody) return;
  plusStreamBody.innerHTML = markdownToHTML(text) + '<span class="plus-caret"></span>';
  scrollToBottom();
}

function plusStreamEnd() {
  if (plusStreamNode && plusStreamNode.parentNode) plusStreamNode.parentNode.removeChild(plusStreamNode);
  plusStreamNode = null;
  plusStreamBody = null;
}

/* ---------- Model Hub UI ---------- */

function plusOpenHub() {
  plusRenderHub();
  openModal("modelsModal");
}

/* Ẩn model OpenRouter không còn tồn tại / không còn miễn phí (kiểm tra qua API công khai) */
let plusOrAlive = null;
(function plusCheckOpenRouter() {
  try {
    fetch("https://openrouter.ai/api/v1/models")
      .then((r) => r.json())
      .then((d) => {
        const ok = {};
        (d.data || []).forEach((m) => {
          const p = m.pricing || {};
          if (parseFloat(p.prompt) === 0 && parseFloat(p.completion) === 0) ok[m.id] = true;
        });
        if (Object.keys(ok).length) {
          plusOrAlive = ok;
          if (typeof plusRenderHub === "function") plusRenderHub();
        }
      })
      .catch(() => {});
  } catch (e) {}
})();

function plusRenderHub() {
  const list = $("#mhList");
  if (!list) return;
  const q = (plusHubState.q || "").trim().toLowerCase();
  const tag = plusHubState.tag;

  const items = PLUS_MODELS.filter((m) => {
    if (m.provider === "openrouter" && plusOrAlive && !plusOrAlive[m.model]) return false;
    if (!plusUsable(m) && settings.provider !== m.id) return false;
    if (tag !== "all" && m.tags.indexOf(tag) === -1) return false;
    if (!q) return true;
    return (m.name + " " + m.model + " " + m.desc).toLowerCase().indexOf(q) !== -1;
  });

  const customs = plusGetCustomModels().filter((m) => {
    if (!q) return true;
    return (m.name + " " + m.model).toLowerCase().indexOf(q) !== -1;
  });

  const frag = document.createDocumentFragment();

  /* dải nhân vật anime */
  if (tag === "all" || tag === "anime") {
    const cast = document.createElement("div");
    cast.className = "mh-cast";
    const title = document.createElement("h3");
    title.className = "mh-sec-title";
    title.textContent = "Nhân vật Anime";
    cast.appendChild(title);
    const row = document.createElement("div");
    row.className = "mh-cast-row";
    PLUS_CHARACTERS.forEach((c) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "mh-cast-card" + (plusActiveCharacter().id === c.id ? " is-on" : "");
      b.style.setProperty("--cast", c.color);
      b.innerHTML = '<span class="mh-cast-emoji">' + c.emoji + "</span>"
        + '<span class="mh-cast-name">' + escapeHTML(c.name) + "</span>"
        + '<small>' + escapeHTML(c.tagline) + "</small>";
      b.addEventListener("click", () => {
        settings.character = c.id;
        saveSettings();
        plusSyncComposerLabel();
        plusRenderHub();
        showToast("Nhân vật: " + c.name);
      });
      row.appendChild(b);
    });
    cast.appendChild(row);
    frag.appendChild(cast);
  }

  const grid = document.createElement("div");
  grid.className = "mh-grid";

  items.forEach((m) => {
    const p = PLUS_PROVIDERS[m.provider] || {};
    const needKey = !!(p.needsKey && !plusGetKeys()[m.provider]);
    const card = document.createElement("button");
    card.type = "button";
    card.className = "mh-card" + (settings.provider === m.id ? " is-on" : "");
    card.innerHTML =
      '<div class="mh-card-top"><strong>' + escapeHTML(m.name) + "</strong>"
      + (needKey ? '<span class="mh-badge key">KEY</span>' : '<span class="mh-badge free">FREE</span>')
      + "</div>"
      + '<p class="mh-card-prov">' + escapeHTML(p.label || m.provider) + "</p>"
      + '<p class="mh-card-desc">' + escapeHTML(m.desc || "") + "</p>"
      + '<div class="mh-card-tags">' + (m.tags || []).map((t) => "<span>#" + t + "</span>").join("") + "</div>";
    card.addEventListener("click", () => plusSelectModel(m.id));
    grid.appendChild(card);
  });

  customs.forEach((m) => {
    const card = document.createElement("button");
    card.type = "button";
    card.className = "mh-card" + (settings.provider === m.id ? " is-on" : "");
    card.innerHTML =
      '<div class="mh-card-top"><strong>' + escapeHTML(m.name) + '</strong><span class="mh-badge key">CUSTOM</span></div>'
      + '<p class="mh-card-prov">Tự nhập</p>'
      + '<p class="mh-card-desc">' + escapeHTML(m.model) + "</p>";
    card.addEventListener("click", () => plusSelectModel(m.id));
    grid.appendChild(card);
  });

  if (!items.length && !customs.length) {
    const empty = document.createElement("p");
    empty.className = "mh-empty";
    empty.textContent = "Không tìm thấy mô hình nào. Thử từ khóa khác.";
    grid.appendChild(empty);
  }

  frag.appendChild(grid);
  list.replaceChildren(frag);
}

function plusSelectModel(id) {
  const m = findPlusModel(id);
  if (!m) return;
  settings.provider = id;
  saveSettings();
  plusSyncComposerLabel();
  updateModelInfoText();
  plusRenderHub();
  const p = PLUS_PROVIDERS[m.provider];
  if (p && p.needsKey && !plusGetKeys()[m.provider] && m.provider !== "rika") {
    showToast(m.name + " cần API key — bấm 🔑 API Key");
    plusToggleKeys(true);
  } else {
    showToast("Đã chọn: " + m.name);
  }
}

function plusToggleKeys(forceOpen) {
  const panel = $("#mhKeys");
  const btn = $("#mhKeysToggle");
  if (!panel) return;
  const willOpen = typeof forceOpen === "boolean" ? forceOpen : panel.classList.contains("hidden");
  panel.classList.toggle("hidden", !willOpen);
  if (btn) btn.classList.toggle("is-on", willOpen);
  if (willOpen) plusRenderKeys();
}

function plusRenderKeys() {
  const wrap = $("#mhKeyList");
  if (!wrap) return;
  const keys = plusGetKeys();
  const frag = document.createDocumentFragment();
  Object.keys(PLUS_PROVIDERS).forEach((pid) => {
    const p = PLUS_PROVIDERS[pid];
    if (!p.needsKey) return;
    const row = document.createElement("div");
    row.className = "mh-key-row";
    const label = document.createElement("div");
    label.className = "mh-key-label";
    label.innerHTML = "<strong>" + escapeHTML(p.label) + "</strong><small>" + escapeHTML(p.note) + "</small>";
    const input = document.createElement("input");
    input.type = "password";
    input.className = "mh-key-input";
    input.placeholder = "dán API key...";
    input.value = keys[pid] || "";
    input.autocomplete = "off";
    const save = document.createElement("button");
    save.type = "button";
    save.className = "mh-key-save";
    save.textContent = "Lưu";
    save.addEventListener("click", () => {
      plusSetKey(pid, input.value.trim());
      plusRenderHub();
      showToast(input.value.trim() ? "Đã lưu key " + p.label : "Đã xoá key " + p.label);
    });
    const link = document.createElement("a");
    link.className = "mh-key-link";
    link.href = p.keyUrl;
    link.target = "_blank";
    link.rel = "noopener";
    link.textContent = "Lấy key miễn phí ↗";
    row.append(label, input, save, link);
    frag.appendChild(row);
  });
  wrap.replaceChildren(frag);

  const customList = $("#mhCustomList");
  const customs = plusGetCustomModels();
  if (customList) {
    customList.replaceChildren();
    customs.forEach((m) => {
      const row = document.createElement("div");
      row.className = "mh-custom-row";
      row.innerHTML = "<span><strong>" + escapeHTML(m.name) + "</strong><small>" + escapeHTML(m.model) + "</small></span>";
      const del = document.createElement("button");
      del.type = "button";
      del.textContent = "Xoá";
      del.addEventListener("click", () => {
        const next = plusGetCustomModels().filter((x) => x.id !== m.id);
        plusSaveCustomModels(next);
        if (settings.provider === m.id) settings.provider = DEFAULT_SETTINGS.provider;
        plusRenderKeys();
        plusRenderHub();
      });
      row.appendChild(del);
      customList.appendChild(row);
    });
  }
}

function plusAddCustomModel() {
  const url = $("#mhCustomUrl")?.value.trim();
  const model = $("#mhCustomModel")?.value.trim();
  const key = $("#mhCustomKey")?.value.trim();
  if (!url || !model) { showToast("Cần URL và tên model."); return; }
  const list = plusGetCustomModels();
  const item = {
    id: "plus|custom|" + Date.now().toString(36),
    provider: "custom",
    model,
    url,
    key,
    name: model.split("/").pop().slice(0, 28),
    tags: ["custom"],
    desc: "Mô hình tự nhập"
  };
  list.push(item);
  plusSaveCustomModels(list);
  $("#mhCustomUrl").value = "";
  $("#mhCustomModel").value = "";
  $("#mhCustomKey").value = "";
  plusRenderKeys();
  plusRenderHub();
  showToast("Đã thêm mô hình.");
}

/* ---------- Studio 3D ---------- */

const STUDIO_AVATARS = {
  robot: "https://cdn.jsdelivr.net/gh/mrdoob/three.js@r160/examples/models/gltf/RobotExpressive/RobotExpressive.glb",
  soldier: "https://cdn.jsdelivr.net/gh/mrdoob/three.js@r160/examples/models/gltf/Soldier.glb",
  xbot: "https://cdn.jsdelivr.net/gh/mrdoob/three.js@r160/examples/models/gltf/Xbot.glb"
};

function plusOpenStudio() {
  openModal("studioModal");
  plusStudioBoot();
}

async function plusStudioBoot() {
  if (plusStudio) { plusStudioResize(); return; }
  const loading = $("#studioLoading");
  if (loading) loading.classList.remove("hidden");
  try {
    const THREE = await import("three");
    const controlsMod = await import("three/addons/controls/OrbitControls.js");
    const loaderMod = await import("three/addons/loaders/GLTFLoader.js");
    let vrmMod = null;
    try { vrmMod = await import("@pixiv/three-vrm"); } catch (e) { vrmMod = null; }

    const canvas = $("#studioCanvas");
    if (!canvas) return;

    const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, preserveDrawingBuffer: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    if ("outputColorSpace" in renderer) renderer.outputColorSpace = THREE.SRGBColorSpace;

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(34, 1, 0.1, 200);
    camera.position.set(0, 1.4, 3.4);

    const controls = new controlsMod.OrbitControls(camera, canvas);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.minDistance = 1.2;
    controls.maxDistance = 9;
    controls.target.set(0, 1.05, 0);

    scene.add(new THREE.HemisphereLight(0xffffff, 0x556080, 2.4));
    const key = new THREE.DirectionalLight(0xffffff, 2.6);
    key.position.set(2.5, 4, 3);
    scene.add(key);
    const rim = new THREE.DirectionalLight(0x8fc3ff, 1.4);
    rim.position.set(-3, 2.5, -2.5);
    scene.add(rim);

    const loader = new loaderMod.GLTFLoader();
    if (vrmMod && vrmMod.VRMLoaderPlugin) {
      loader.register((parser) => new vrmMod.VRMLoaderPlugin(parser));
    }

    plusStudio = {
      THREE, scene, camera, renderer, controls, loader, vrmMod,
      mixer: null, current: null, raf: 0, autoRotate: false, avatar: "robot"
    };
    window.__RS = plusStudio;
    window.__RSTHREE = THREE;

    plusStudioLoop();
    plusStudioResize();
    window.addEventListener("resize", plusStudioResize);
    plusStudioLoad(STUDIO_AVATARS.robot, "robot");
  } catch (error) {
    console.error("Studio 3D:", error);
    if (loading) { loading.textContent = "Không tải được thư viện 3D. Kiểm tra mạng rồi thử lại."; }
  }
}

function plusStudioLoop() {
  if (!plusStudio) return;
  const s = plusStudio;
  s.raf = requestAnimationFrame(plusStudioLoop);
  const dt = 0.016;
  if (s.mixer) s.mixer.update(dt);
  if (s.current && s.autoRotate) s.current.rotation.y += dt * 0.5;
  s.controls.update();
  s.renderer.render(s.scene, s.camera);
}

function plusStudioResize() {
  const s = plusStudio;
  if (!s) return;
  const canvas = s.renderer.domElement;
  const w = canvas.clientWidth || 480;
  const h = canvas.clientHeight || 420;
  s.renderer.setSize(w, h, false);
  s.camera.aspect = w / h;
  s.camera.updateProjectionMatrix();
}

function plusStudioClear() {
  const s = plusStudio;
  if (!s || !s.current) return;
  s.scene.remove(s.current);
  if (s.mixer) { s.mixer.stopAllAction(); s.mixer = null; }
  s.current = null;
}

function plusMeasureModel(THREE, root) {
  const pts = [];
  root.updateWorldMatrix(true, true);
  root.traverse((o) => {
    if (!o.isMesh || !o.geometry || !o.geometry.attributes || !o.geometry.attributes.position) return;
    const pos = o.geometry.attributes.position;
    const v = new THREE.Vector3();
    const step = Math.max(1, Math.floor(pos.count / 1500));
    for (let i = 0; i < pos.count; i += step) {
      v.fromBufferAttribute(pos, i).applyMatrix4(o.matrixWorld);
      pts.push([v.x, v.y, v.z]);
    }
  });
  if (!pts.length) return null;
  const q = (arr, p) => {
    const a = arr.slice().sort((x, y) => x - y);
    return a[Math.min(a.length - 1, Math.max(0, Math.floor(a.length * p)))];
  };
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  const zs = pts.map((p) => p[2]);
  return {
    lo: [q(xs, 0.02), q(ys, 0.02), q(zs, 0.02)],
    hi: [q(xs, 0.98), q(ys, 0.98), q(zs, 0.98)]
  };
}

function plusStudioLoad(source, keyName, isObjectURL) {
  const s = plusStudio;
  if (!s) return;
  const loading = $("#studioLoading");
  if (loading) { loading.classList.remove("hidden"); loading.textContent = "Đang tải mô hình 3D…"; }

  s.loader.load(
    source,
    (gltf) => {
      try {
        plusStudioClear();
        const root = gltf.scene || gltf.scenes[0];

        /* đo kích thước thật bằng分位顶点 (bỏ vertex lỗi/zời), rồi đặt camera */
        const bounds = plusMeasureModel(s.THREE, root);
        let height = bounds ? Math.max(bounds.hi[1] - bounds.lo[1], 0.001) : 1.8;
        let cx = 0, cz = 0, floorY = 0;
        if (bounds) {
          cx = (bounds.lo[0] + bounds.hi[0]) / 2;
          cz = (bounds.lo[2] + bounds.hi[2]) / 2;
          floorY = bounds.lo[1];
        }
        root.position.x -= cx;
        root.position.z -= cz;
        root.position.y -= floorY;

        s.controls.minDistance = height * 0.7;
        s.controls.maxDistance = height * 8;
        s.camera.near = Math.max(height * 0.01, 0.05);
        s.camera.far = height * 60;
        s.camera.updateProjectionMatrix();
        s.camera.position.set(0, height * 0.62, height * 2.3);
        s.controls.target.set(0, height * 0.55, 0);
        s.controls.update();

        if (gltf.userData && gltf.userData.vrm && s.vrmMod && s.vrmMod.VRMUtils) {
          try {
            s.vrmMod.VRMUtils.removeUnnecessaryVertices(root);
            s.vrmMod.VRMUtils.removeUnnecessaryJoints(root);
          } catch {}
          root.rotation.y = Math.PI;
        }

        s.scene.add(root);
        s.current = root;

        if (gltf.animations && gltf.animations.length) {
          s.mixer = new s.THREE.AnimationMixer(root);
          const idle = gltf.animations.find((c) => /idle/i.test(c.name)) || gltf.animations[0];
          s.mixer.clipAction(idle).play();
        }

        if (loading) loading.classList.add("hidden");
        if (keyName) {
          $$("#studioModal .studio-av").forEach((b) => b.classList.toggle("is-on", b.dataset.avatar === keyName));
        }
        const sub = $("#studioSub");
        if (sub) sub.textContent = isObjectURL ? "Mô hình của bạn" : (keyName || "3D").toUpperCase();
      } catch (error) {
        console.error(error);
        if (loading) { loading.textContent = "Mô hình không hợp lệ."; }
      }
    },
    undefined,
    () => {
      if (loading) { loading.textContent = "Không tải được mô hình. Thử mô hình khác."; }
    }
  );
}

/* ---------- Voice ---------- */

function plusSpeak(text, btn) {
  if (!("speechSynthesis" in window)) { showToast("Thiết bị không hỗ trợ đọc."); return; }
  const synth = window.speechSynthesis;
  if (btn && btn.dataset.on === "1") {
    synth.cancel();
    btn.dataset.on = "";
    btn.textContent = "🔊 Đọc";
    return;
  }
  synth.cancel();
  const clean = String(text || "")
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/[#*_>`|]/g, "")
    .replace(/\s+/g, " ")
    .slice(0, 2500);
  if (!clean) return;
  const u = new SpeechSynthesisUtterance(clean);
  let lang = "vi-VN";
  try { lang = localStorage.getItem(PLUS_TTS_KEY) || "vi-VN"; } catch {}
  u.lang = lang;
  u.rate = 1.02;
  u.onend = () => { if (btn) { btn.dataset.on = ""; btn.textContent = "🔊 Đọc"; } };
  if (btn) { btn.dataset.on = "1"; btn.textContent = "⏹ Dừng"; }
  synth.speak(u);
}

function plusSetupMic() {
  const bar = document.querySelector(".u452-bar");
  const attach = $("#attachBtn");
  if (!bar || !attach || $("#micBtnPlus")) return;

  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  const btn = document.createElement("button");
  btn.type = "button";
  btn.id = "micBtnPlus";
  btn.className = "u452-add mic-btn";
  btn.title = "Nói để nhập";
  btn.setAttribute("aria-label", "Nhập bằng giọng nói");
  btn.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 3a3 3 0 0 1 3 3v6a3 3 0 0 1-6 0V6a3 3 0 0 1 3-3Z"/><path d="M5 11a7 7 0 0 0 14 0M12 18.5V21"/></svg>';
  attach.insertAdjacentElement("afterend", btn);

  if (!SR) {
    btn.classList.add("is-off");
    btn.addEventListener("click", () => showToast("Trình duyệt này không hỗ trợ nhập giọng nói."));
    return;
  }

  let rec = null;
  let active = false;
  btn.addEventListener("click", () => {
    if (active) { try { rec.stop(); } catch {} return; }
    try {
      rec = new SR();
      rec.lang = "vi-VN";
      rec.interimResults = false;
      rec.continuous = false;
      rec.onresult = (ev) => {
        const text = Array.from(ev.results).map((r) => r[0].transcript).join(" ").trim();
        const input = $("#userInput");
        if (input && text) {
          input.value = (input.value ? input.value + " " : "") + text;
          input.dispatchEvent(new Event("input"));
          input.focus();
        }
      };
      rec.onend = () => { active = false; btn.classList.remove("is-rec"); };
      rec.onerror = () => { active = false; btn.classList.remove("is-rec"); };
      rec.start();
      active = true;
      btn.classList.add("is-rec");
    } catch {
      showToast("Không mở được micro.");
    }
  });
}

/* ---------- Export chat ---------- */

function plusExportChat() {
  const chat = getCurrentChat();
  if (!chat || !chat.messages.length) { showToast("Chưa có nội dung để xuất."); return; }
  const ch = plusActiveCharacter();
  let md = "# " + (chat.title || "Rika AI") + "\n\n";
  md += "_Xuất lúc " + new Date().toLocaleString("vi-VN") + " · nhân vật: " + ch.name + "_\n\n---\n\n";
  chat.messages.forEach((m) => {
    md += (m.role === "user" ? "## Bạn" : "## " + (m.modelName || "Rika")) + "\n\n" + m.content + "\n\n";
  });
  const blob = new Blob([md], { type: "text/markdown;charset=utf-8" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = (chat.title || "rika-chat").replace(/[\\/:*?"<>|]/g, "-").slice(0, 48) + ".md";
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  showToast("Đã xuất hội thoại.");
}

/* ---------- init ---------- */

function plusInit() {
  plusSyncComposerLabel();
  plusSetupMic();

  const head = document.querySelector(".history-heading");
  const clearBtn = $("#clearHistoryBtn");
  if (head && clearBtn && !$("#exportChatBtn")) {
    const b = document.createElement("button");
    b.id = "exportChatBtn";
    b.type = "button";
    b.title = "Xuất hội thoại";
    b.setAttribute("aria-label", "Xuất hội thoại");
    b.innerHTML = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 3v12m0 0 4-4m-4 4-4-4"/><path d="M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2"/></svg>';
    b.addEventListener("click", plusExportChat);
    clearBtn.insertAdjacentElement("beforebegin", b);
  }

  const search = $("#mhSearch");
  if (search) {
    search.addEventListener("input", () => {
      plusHubState.q = search.value;
      plusRenderHub();
    });
  }

  $$("#mhTabs .mh-tab").forEach((tab) => {
    tab.addEventListener("click", () => {
      plusHubState.tag = tab.dataset.tag || "all";
      $$("#mhTabs .mh-tab").forEach((t) => t.classList.toggle("is-on", t === tab));
      plusRenderHub();
    });
  });

  $("#mhKeysToggle")?.addEventListener("click", () => plusToggleKeys());
  $("#mhCustomAdd")?.addEventListener("click", plusAddCustomModel);

  $$("#studioModal .studio-av").forEach((b) => {
    b.addEventListener("click", () => {
      const id = b.dataset.avatar;
      if (!STUDIO_AVATARS[id]) return;
      plusStudioLoad(STUDIO_AVATARS[id], id, false);
    });
  });

  $("#studioFile")?.addEventListener("change", (e) => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    const url = URL.createObjectURL(file);
    plusStudioLoad(url, "upload", true);
    e.target.value = "";
  });

  $("#studioRotate")?.addEventListener("click", () => {
    if (!plusStudio) return;
    plusStudio.autoRotate = !plusStudio.autoRotate;
    $("#studioRotate")?.classList.toggle("is-on", plusStudio.autoRotate);
  });

  $("#studioReset")?.addEventListener("click", () => {
    if (!plusStudio || !plusStudio.current) return;
    const box = new plusStudio.THREE.Box3().setFromObject(plusStudio.current);
    const size = box.getSize(new plusStudio.THREE.Vector3());
    const height = Math.max(size.y, 0.6);
    plusStudio.camera.position.set(0, height * 0.95, height * 2.1);
    plusStudio.controls.target.set(0, height * 0.55, 0);
    plusStudio.current.rotation.y = 0;
    plusStudio.controls.update();
  });

  $("#studioShot")?.addEventListener("click", () => {
    if (!plusStudio) return;
    plusStudio.renderer.render(plusStudio.scene, plusStudio.camera);
    const url = plusStudio.renderer.domElement.toDataURL("image/png");
    const a = document.createElement("a");
    a.href = url;
    a.download = "rika-3d.png";
    document.body.appendChild(a);
    a.click();
    setTimeout(() => a.remove(), 500);
    showToast("Đã lưu ảnh 3D.");
  });
}

/* Khởi động sau khi toàn bộ module PLUS đã sẵn sàng */
if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", initialize, { once: true });
} else {
  initialize();
}
