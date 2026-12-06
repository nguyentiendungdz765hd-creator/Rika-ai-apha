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
const MAX_TEXT_PREVIEW_CHARS = 35000;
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
          generatedImage: m.generatedImage && typeof m.generatedImage === "object"
            ? {
                url: String(m.generatedImage.url || ""),
                prompt: String(m.generatedImage.prompt || ""),
                aspect: String(m.generatedImage.aspect || "1:1"),
                width: Number(m.generatedImage.width) || 512,
                height: Number(m.generatedImage.height) || 512,
                verified: !!m.generatedImage.verified
              }
            : null,
          attachments: Array.isArray(m.attachments)
            ? m.attachments
                .filter((a) => a && typeof a.name === "string")
                .map((a) => ({
                  name: String(a.name),
                  size: Number(a.size) || 0,
                  ext: String(a.ext || getExt(a.name)),
                  kind: a.kind ? String(a.kind) : "",
                  mimeType: a.mimeType ? String(a.mimeType) : "",
                  dataUrl: typeof a.dataUrl === "string" && a.dataUrl.startsWith("data:image/") ? a.dataUrl : ""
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

  content.append(name);

  if (message.role === "user" && Array.isArray(message.attachments) && message.attachments.length) {
    const imgAtts = message.attachments.filter((att) => att.dataUrl);
    if (imgAtts.length) {
      const imgGrid = document.createElement("div");
      imgGrid.className = "message-images";
      imgAtts.forEach((att) => {
        const wrap = document.createElement("div");
        wrap.className = "message-image-wrap";
        const img = document.createElement("img");
        img.className = "message-image";
        img.src = att.dataUrl;
        img.alt = att.name || "Ảnh đính kèm";
        wrap.addEventListener("click", () => openImageLightbox(att.dataUrl, att.name));
        wrap.appendChild(img);
        imgGrid.appendChild(wrap);
      });
      content.appendChild(imgGrid);
    }
  }

  if (message.role === "assistant" && message.generatedImage && message.generatedImage.url) {
    content.appendChild(renderCompletedGeneratedImage(message.generatedImage));
  }

  if (message.content && message.content.trim()) {
    const body = document.createElement("div");
    body.className = "message-body";
    body.innerHTML = markdownToHTML(message.content);
    content.appendChild(body);
  }

  if (message.role === "user" && Array.isArray(message.attachments) && message.attachments.length) {
    const nonImgAtts = message.attachments.filter((att) => !att.dataUrl);
    if (nonImgAtts.length) {
      const chips = document.createElement("div");
      chips.className = "message-attachments";
      nonImgAtts.forEach((att) => {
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

    content.querySelectorAll(".message-body pre").forEach((pre) => {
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
    chip.className = "attachment-chip" + (att.kind === "image" && att.dataUrl ? " attachment-thumb-chip" : "");

    if (att.kind === "image" && att.dataUrl) {
      const thumb = document.createElement("img");
      thumb.className = "attachment-thumb";
      thumb.src = att.dataUrl;
      thumb.alt = att.name;
      thumb.addEventListener("click", () => openImageLightbox(att.dataUrl, att.name));
      chip.appendChild(thumb);
    } else {
      chip.appendChild(makeAttachmentIcon());
    }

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

function loadExternalScriptOnce(src) {
  return new Promise((resolve, reject) => {
    const existing = Array.from(document.scripts).find((s) => s.src === src);
    if (existing) { resolve(); return; }
    const s = document.createElement("script");
    s.src = src;
    s.onload = () => resolve();
    s.onerror = () => reject(new Error("Không tải được thư viện: " + src));
    document.head.appendChild(s);
  });
}

function truncateExtractedText(text) {
  const clean = String(text || "").replace(/\u0000/g, "").trim();
  if (!clean) return "";
  return clean.length > MAX_TEXT_PREVIEW_CHARS
    ? clean.slice(0, MAX_TEXT_PREVIEW_CHARS) + "\n\n[… nội dung đã được rút gọn]"
    : clean;
}

async function extractPdfText(file) {
  if (!window.pdfjsLib) {
    await loadExternalScriptOnce("https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.min.js");
  }
  const pdfjs = window.pdfjsLib;
  if (!pdfjs) throw new Error("Thiếu thư viện đọc PDF.");
  if (pdfjs.GlobalWorkerOptions && !pdfjs.GlobalWorkerOptions.workerSrc) {
    pdfjs.GlobalWorkerOptions.workerSrc = "https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.worker.min.js";
  }

  const buf = await file.arrayBuffer();
  const pdf = await pdfjs.getDocument({ data: new Uint8Array(buf) }).promise;
  const pagesText = [];
  const maxPages = Math.min(pdf.numPages || 0, 40);

  for (let p = 1; p <= maxPages; p++) {
    const page = await pdf.getPage(p);
    const tc = await page.getTextContent();
    const line = (tc.items || []).map((it) => it.str || "").join(" ").replace(/\s+/g, " ").trim();
    if (line) pagesText.push(`[Trang ${p}]\n${line}`);
  }

  const combined = pagesText.join("\n\n").trim();
  if (combined) {
    const suffix = pdf.numPages > maxPages ? `\n\n[… chỉ đọc ${maxPages}/${pdf.numPages} trang đầu]` : "";
    return { kind: "text", content: truncateExtractedText(combined + suffix) };
  }

  // Nếu PDF dạng scan/ảnh (không có text layer), render tất cả các trang (tối đa 8 trang) thành ảnh gửi AI Vision
  if (pdf.numPages >= 1) {
    const maxImgPages = Math.min(pdf.numPages, 8);
    const pages = [];
    for (let p = 1; p <= maxImgPages; p++) {
      const page = await pdf.getPage(p);
      const vp = page.getViewport({ scale: 1.5 });
      const canvas = document.createElement("canvas");
      canvas.width = Math.min(vp.width, 1100);
      canvas.height = Math.round(vp.height * (canvas.width / vp.width));
      const scale = canvas.width / vp.width;
      await page.render({
        canvasContext: canvas.getContext("2d"),
        viewport: page.getViewport({ scale: 1.5 * scale })
      }).promise;
      const dataUrl = canvas.toDataURL("image/jpeg", 0.82);
      pages.push({
        name: `${file.name} (Trang ${p}/${pdf.numPages})`,
        kind: "image",
        content: dataUrl.split(",")[1] || "",
        mimeType: "image/jpeg",
        dataUrl
      });
    }
    return { kind: "multi_image", pages, totalPages: pdf.numPages };
  }

  return { kind: "text", content: "[PDF trống, không có nội dung văn bản]" };
}

async function extractDocxText(file) {
  const buf = await file.arrayBuffer();
  if (!window.mammoth) {
    try { await loadExternalScriptOnce("https://cdn.jsdelivr.net/npm/mammoth@1.8.0/mammoth.browser.min.js"); } catch {}
  }
  if (window.mammoth) {
    const res = await window.mammoth.extractRawText({ arrayBuffer: buf });
    const text = truncateExtractedText(res && res.value);
    if (text) return text;
  }

  // Fallback bằng JSZip đọc trực tiếp word/document.xml
  if (!window.JSZip) {
    await loadExternalScriptOnce("https://cdn.jsdelivr.net/npm/jszip@3.10.1/dist/jszip.min.js");
  }
  if (window.JSZip) {
    const zip = await window.JSZip.loadAsync(buf);
    const docXml = await zip.file("word/document.xml")?.async("string");
    if (docXml) {
      const parser = new DOMParser();
      const xml = parser.parseFromString(docXml, "application/xml");
      const paras = Array.from(xml.getElementsByTagName("w:p"));
      const lines = paras.map((p) =>
        Array.from(p.getElementsByTagName("w:t")).map((t) => t.textContent || "").join("")
      ).filter(Boolean);
      const joined = truncateExtractedText(lines.join("\n"));
      if (joined) return joined;
    }
  }
  throw new Error("Không trích xuất được nội dung từ tệp DOCX.");
}

async function extractLegacyDocText(file) {
  const buf = await file.arrayBuffer();
  const bytes = new Uint8Array(buf);
  // Trích xuất chuỗi ASCII/Unicode đọc được từ file .doc nhị phân
  let out = "";
  let run = "";
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i];
    if ((b >= 32 && b <= 126) || b === 10 || b === 13 || b === 9) {
      run += String.fromCharCode(b);
    } else {
      if (run.trim().length >= 8) out += run.trim() + "\n";
      run = "";
    }
  }
  if (run.trim().length >= 8) out += run.trim();
  const clean = truncateExtractedText(out);
  if (clean && clean.length >= 20) return clean;
  return "[Tệp .doc định dạng cũ không thể đọc đầy đủ trên trình duyệt — hãy lưu lại thành .docx hoặc .pdf]";
}

async function extractExcelText(file) {
  if (!window.XLSX) {
    await loadExternalScriptOnce("https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js");
  }
  if (!window.XLSX) throw new Error("Thiếu thư viện đọc Excel.");
  const buf = await file.arrayBuffer();
  const wb = window.XLSX.read(buf, { type: "array" });
  const parts = [];
  (wb.SheetNames || []).slice(0, 10).forEach((name) => {
    const sheet = wb.Sheets[name];
    const csv = window.XLSX.utils.sheet_to_csv(sheet);
    if (csv && csv.trim()) parts.push(`[Sheet: ${name}]\n${csv.trim()}`);
  });
  return truncateExtractedText(parts.join("\n\n")) || "[Bảng tính trống]";
}

async function extractPptxText(file) {
  if (!window.JSZip) {
    await loadExternalScriptOnce("https://cdn.jsdelivr.net/npm/jszip@3.10.1/dist/jszip.min.js");
  }
  if (!window.JSZip) throw new Error("Thiếu thư viện đọc PPTX.");
  const buf = await file.arrayBuffer();
  const zip = await window.JSZip.loadAsync(buf);
  const slideFiles = Object.keys(zip.files)
    .filter((k) => /^ppt\/slides\/slide\d+\.xml$/i.test(k))
    .sort((a, b) => {
      const na = parseInt(a.match(/\d+/)?.[0] || "0", 10);
      const nb = parseInt(b.match(/\d+/)?.[0] || "0", 10);
      return na - nb;
    });

  const parts = [];
  const parser = new DOMParser();
  for (let i = 0; i < Math.min(slideFiles.length, 40); i++) {
    const xmlStr = await zip.file(slideFiles[i]).async("string");
    const xml = parser.parseFromString(xmlStr, "application/xml");
    const texts = Array.from(xml.getElementsByTagName("a:t")).map((n) => n.textContent || "").filter(Boolean);
    if (texts.length) parts.push(`[Slide ${i + 1}]\n${texts.join(" ")}`);
  }
  return truncateExtractedText(parts.join("\n\n")) || "[Bài trình chiếu không có chữ]";
}

async function readFileContent(file) {
  const ext = getExt(file.name);

  if (TEXT_EXTS.has(ext) || file.type.startsWith("text/")) {
    const text = await file.text();
    return { kind: "text", content: truncateExtractedText(text) };
  }

  if (ext === "rtf") {
    const raw = await file.text();
    const stripped = raw.replace(/\{\\[^{}]*\}/g, "").replace(/\\[a-z]+\d*\s?/gi, "").replace(/[{}]/g, "");
    return { kind: "text", content: truncateExtractedText(stripped) };
  }

  if (ext === "pdf" || file.type === "application/pdf") {
    return await extractPdfText(file);
  }

  if (ext === "docx" || file.type === "application/vnd.openxmlformats-officedocument.wordprocessingml.document") {
    const content = await extractDocxText(file);
    return { kind: "text", content };
  }

  if (ext === "doc" || file.type === "application/msword") {
    const content = await extractLegacyDocText(file);
    return { kind: "text", content };
  }

  if (ext === "xlsx" || ext === "xls" || /spreadsheetml|ms-excel/i.test(file.type || "")) {
    const content = await extractExcelText(file);
    return { kind: "text", content };
  }

  if (ext === "pptx" || /presentationml/i.test(file.type || "")) {
    const content = await extractPptxText(file);
    return { kind: "text", content };
  }

  if (IMAGE_EXTS.has(ext) || file.type.startsWith("image/")) {
    const compressed = await compressImageFile(file);
    return {
      kind: "image",
      content: compressed.base64,
      mimeType: compressed.mimeType,
      dataUrl: compressed.dataUrl
    };
  }

  return { kind: "binary", content: "" };
}

async function compressImageFile(file) {
  const rawDataUrl = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(new Error("Không đọc được ảnh."));
    reader.readAsDataURL(file);
  });

  const mime = file.type && file.type.startsWith("image/") ? file.type : "image/jpeg";
  if (file.size <= 320 * 1024 && (mime === "image/jpeg" || mime === "image/png" || mime === "image/webp")) {
    return {
      mimeType: mime,
      dataUrl: rawDataUrl,
      base64: rawDataUrl.split(",")[1] || ""
    };
  }

  return await new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const maxDim = 1280;
      let w = img.naturalWidth || img.width || 800;
      let h = img.naturalHeight || img.height || 600;
      if (w > maxDim || h > maxDim) {
        if (w >= h) { h = Math.round((h * maxDim) / w); w = maxDim; }
        else { w = Math.round((w * maxDim) / h); h = maxDim; }
      }
      const canvas = document.createElement("canvas");
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext("2d");
      ctx.drawImage(img, 0, 0, w, h);
      const outUrl = canvas.toDataURL("image/jpeg", 0.84);
      resolve({
        mimeType: "image/jpeg",
        dataUrl: outUrl,
        base64: outUrl.split(",")[1] || ""
      });
    };
    img.onerror = () => {
      resolve({
        mimeType: mime,
        dataUrl: rawDataUrl,
        base64: rawDataUrl.split(",")[1] || ""
      });
    };
    img.src = rawDataUrl;
  });
}

async function addAttachment(file) {
  if (!file) return;
  if (file.size > MAX_UPLOAD_BYTES) {
    showToast(`"${file.name}" vượt quá ${humanSize(MAX_UPLOAD_BYTES)}.`);
    return;
  }
  if (pendingAttachments.length >= 10) {
    showToast("Tối đa 10 tệp/trang ảnh mỗi tin nhắn.");
    return;
  }

  const ext = getExt(file.name);
  let kind = "binary", content = "", mimeType = "", dataUrl = "";
  try {
    const result = await readFileContent(file);
    if (result && result.kind === "multi_image" && Array.isArray(result.pages)) {
      const slots = 10 - pendingAttachments.length;
      const toAdd = result.pages.slice(0, slots);
      toAdd.forEach((pg) => {
        pendingAttachments.push({
          id: makeId(),
          name: pg.name || file.name,
          size: Math.round(file.size / Math.max(1, result.totalPages || 1)),
          ext,
          kind: "image",
          content: pg.content || "",
          mimeType: pg.mimeType || "image/jpeg",
          dataUrl: pg.dataUrl || ""
        });
      });
      renderAttachmentBar();
      syncComposerReady();
      if (result.totalPages > toAdd.length) {
        showToast(`Đã đọc ${toAdd.length}/${result.totalPages} trang ảnh từ PDF.`);
      } else {
        showToast(`Đã đọc đủ ${toAdd.length} trang PDF.`);
      }
      return;
    }
    kind = result.kind;
    content = result.content;
    mimeType = result.mimeType || "";
    dataUrl = result.dataUrl || "";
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
    content,
    mimeType,
    dataUrl
  });
  renderAttachmentBar();
  syncComposerReady();
}

function buildAttachmentsForRequest() {
  const nonImg = pendingAttachments.filter((a) => a.kind !== "image");
  if (!nonImg.length) return "";
  const parts = ["[TỆP ĐÍNH KÈM]"];
  nonImg.forEach((att) => {
    parts.push(`\n--- Tệp: ${att.name} (${humanSize(att.size)}) ---`);
    if (att.kind === "text") parts.push(att.content);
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
    else mv.style.width = "";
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

  const rawMessages = conversation.slice(-MAX_CONTEXT_MESSAGES);
  const reqImages = (opts && Array.isArray(opts.images)) ? opts.images : [];
  const messages = rawMessages.map((m, idx) => {
    if (reqImages.length && idx === rawMessages.length - 1 && m.role === "user") {
      return {
        role: "user",
        content: [
          { type: "text", text: String(m.content || "Hãy xem và phân tích bức ảnh này giúp mình.") },
          ...reqImages.map((img) => ({ type: "image_url", image_url: { url: img.dataUrl } }))
        ]
      };
    }
    return m;
  });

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
      const errMsg = data.error || data.message || ("Lỗi HTTP " + response.status);
      if (reqImages.length && response.status >= 400 && response.status < 500) {
        throw new Error("Mô hình hiện tại chưa hỗ trợ đọc ảnh (" + errMsg + "). Hãy mở **Mô hình AI** và chọn mô hình có nhãn **Vision** (như Gemini 3.5 Flash Lite hoặc Nemotron 3.5 VL).");
      }
      throw new Error(errMsg);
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

  if (!hasAttachments && typeof shouldHandleAsImageGen === "function") {
    const imgPrompt = shouldHandleAsImageGen(cleanText);
    if (imgPrompt !== null) {
      return generateImageFlow(imgPrompt);
    }
  }

  let chat = getCurrentChat();
  if (!chat) { createChat(); chat = getCurrentChat(); }
  if (!chat) return;
  if (chat.messages.length >= MAX_MESSAGES_PER_CHAT) {
    showToast("Đã đạt giới hạn chat.");
    return;
  }

  const imageAttachments = pendingAttachments
    .filter((a) => a.kind === "image" && a.dataUrl)
    .map((a) => ({
      name: a.name,
      mimeType: a.mimeType || "image/jpeg",
      data: a.content,
      dataUrl: a.dataUrl
    }));

  const attachmentBlock = buildAttachmentsForRequest();
  const fallbackUserText = imageAttachments.length
    ? "Hãy xem và phân tích bức ảnh này giúp mình."
    : "(chỉ gửi tệp đính kèm)";
  const fullContentForAPI = attachmentBlock
    ? attachmentBlock + "\n\n" + (cleanText || fallbackUserText)
    : (cleanText || fallbackUserText);

  const attachmentMeta = pendingAttachments.map((a) => ({
    name: a.name,
    size: a.size,
    ext: a.ext,
    kind: a.kind,
    mimeType: a.mimeType || "",
    dataUrl: a.kind === "image" ? (a.dataUrl || "") : ""
  }));

  chat.messages.push({
    role: "user",
    content: cleanText || (imageAttachments.length ? "" : "(đã gửi tệp đính kèm)"),
    attachments: attachmentMeta
  });

  if (chat.messages.filter((m) => m.role === "user").length === 1) {
    chat.title = makeTitle(cleanText || (imageAttachments.length ? "Phân tích hình ảnh" : (attachmentMeta[0]?.name || "Tệp đính kèm")));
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
      images: imageAttachments,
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
  if (window.crypto && window.crypto.subtle && typeof window.crypto.subtle.digest === "function") {
    const buf = new TextEncoder().encode(text);
    const hash = await crypto.subtle.digest("SHA-256", buf);
    return Array.from(new Uint8Array(hash))
      .map(b => b.toString(16).padStart(2, "0"))
      .join("");
  }
  let h1 = 0x811c9dc5, h2 = 0x9e3779b9;
  const s = String(text || "");
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193);
    h2 = Math.imul(h2 ^ c, 0x85ebca6b);
  }
  return (h1 >>> 0).toString(16).padStart(8, "0") + (h2 >>> 0).toString(16).padStart(8, "0");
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
  if (id === "cameraModal" && typeof stopCameraStream === "function") {
    stopCameraStream();
  }
  if (id === "planner3dModal" && screen.orientation && typeof screen.orientation.unlock === "function") {
    try { screen.orientation.unlock(); } catch {}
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

let globePaused = false;
let globeResizeHandler = null;
let globeThree = null;
let globeDive = false;

function createFallbackGooseGeo(THREE) {
  const positions = new Float32Array([
     0.18, 0.02,  0.00,
    -0.12, 0.00,  0.50,
    -0.18, 0.00,  0.04,
     0.18, 0.02,  0.00,
    -0.18, 0.00, -0.04,
    -0.12, 0.00, -0.50,
     0.32, 0.03,  0.00,
    -0.22, 0.00,  0.05,
    -0.22, 0.00, -0.05
  ]);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geo.computeVertexNormals();
  return geo;
}

function convertBirdGeometry(THREE, srcMesh, isOwl = false) {
  srcMesh.updateWorldMatrix(true, false);
  const srcGeo = srcMesh.geometry;
  const geo = new THREE.BufferGeometry();
  const getters = ["getX", "getY", "getZ", "getW"];

  for (const name of Object.keys(srcGeo.attributes)) {
    const attr = srcGeo.attributes[name];
    const itemSize = attr.itemSize;
    const arr = new Float32Array(attr.count * itemSize);
    for (let i = 0; i < attr.count; i++) {
      for (let c = 0; c < itemSize; c++) {
        const fn = getters[c];
        arr[i * itemSize + c] = fn && typeof attr[fn] === "function"
          ? attr[fn](i)
          : attr.array[i * itemSize + c];
      }
    }
    geo.setAttribute(name, new THREE.BufferAttribute(arr, itemSize));
  }
  if (srcGeo.index) geo.setIndex(srcGeo.index.clone());
  geo.applyMatrix4(srcMesh.matrixWorld);
  if (isOwl) {
    geo.rotateX(Math.PI / 2);
    geo.rotateY(Math.PI / 2);
  }
  geo.computeBoundingBox();
  const box = geo.boundingBox;
  const center = new THREE.Vector3();
  const size = new THREE.Vector3();
  box.getCenter(center);
  box.getSize(size);
  geo.translate(-center.x, -center.y, -center.z);
  const scale = size.z > 0 ? 1 / size.z : 1;
  geo.scale(scale, scale, scale);
  geo.computeVertexNormals();
  return geo;
}

async function initGlobe() {
  const canvas = $("#earthCanvas");
  const introEl = $("#rikaIntro");
  if (!canvas || !introEl || globeRenderer) return;
  globePaused = false;
  globeDive = false;

  // Build HUD dots & magnifier overlay inside #rikaIntro if not present
  if (!$("#introHud")) {
    const hud = document.createElement("div");
    hud.id = "introHud";
    hud.className = "intro-hud";
    hud.innerHTML = `
      <div class="intro-dots" role="tablist" aria-label="Chọn khung cảnh">
        <button type="button" class="intro-dot is-on" data-scene-p="0.06" aria-label="Cảnh 1: Vòng xoáy"></button>
        <button type="button" class="intro-dot" data-scene-p="0.34" aria-label="Cảnh 2: Mặt trăng"></button>
        <button type="button" class="intro-dot" data-scene-p="0.63" aria-label="Cảnh 3: Bình minh băng"></button>
        <button type="button" class="intro-dot" data-scene-p="0.90" aria-label="Cảnh 4: Đàn chim"></button>
      </div>
    `;
    introEl.appendChild(hud);

    const mag = document.createElement("div");
    mag.id = "introMagnifier";
    mag.className = "intro-mag";
    mag.innerHTML = `
      <svg viewBox="0 0 300 300" fill="none" stroke="#eeeff2">
        <g stroke-width="1">
          <line x1="150" y1="132" x2="150" y2="118"></line>
          <line x1="150" y1="168" x2="150" y2="182"></line>
          <line x1="132" y1="150" x2="118" y2="150"></line>
          <line x1="168" y1="150" x2="182" y2="150"></line>
        </g>
        <circle cx="150" cy="150" r="149" stroke-width="1" stroke-dasharray="460 20 2 20"></circle>
        <circle cx="150" cy="150" r="138" stroke-width="0.7" opacity="0.6" stroke-dasharray="2 6"></circle>
      </svg>
      <div class="intro-mag-label">Ice crystals · 200x</div>
    `;
    introEl.appendChild(mag);
  }

  try {
    let THREE = null;
    let gltfMod = null;
    let meshoptMod = null;
    try {
      THREE = await import("three");
      [gltfMod, meshoptMod] = await Promise.all([
        import("three/addons/loaders/GLTFLoader.js").catch(() => null),
        import("three/addons/libs/meshopt_decoder.module.js").catch(() => null)
      ]);
    } catch {
      THREE = window.THREE || null;
    }
    if (!THREE) return;
    globeThree = THREE;

    const isPhoneView = () => window.innerWidth < 744;
    const getDPR = () => Math.min(window.devicePixelRatio || 1, isPhoneView() ? 1.75 : 1.5);
    const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
    const fract = (v) => v - Math.floor(v);
    const smoothstep = (e0, e1, x) => {
      const t = clamp((x - e0) / (e1 - e0), 0, 1);
      return t * t * (3 - 2 * t);
    };

    globeRenderer = new THREE.WebGLRenderer({
      canvas,
      antialias: false,
      powerPreference: "high-performance"
    });
    globeRenderer.setPixelRatio(getDPR());
    if ("outputColorSpace" in globeRenderer && THREE.SRGBColorSpace) {
      globeRenderer.outputColorSpace = THREE.SRGBColorSpace;
    }
    if ("NoToneMapping" in THREE) globeRenderer.toneMapping = THREE.NoToneMapping;

    const timeUniform = { value: 0 };
    const uAspect = { value: window.innerWidth / Math.max(1, window.innerHeight) };
    const particleSystems = [];

    function makeBirdMat(map, { emissive = 0x000000, flapAmp = 0.14, flapFreq = 11, transparent = false, depthWrite = true } = {}) {
      const mat = new THREE.MeshLambertMaterial({
        color: map ? 0xffffff : 0xeeeff2,
        map: map || null,
        side: THREE.DoubleSide,
        fog: true,
        emissive: new THREE.Color(emissive),
        transparent,
        depthWrite,
        opacity: 1
      });
      mat.onBeforeCompile = (shader) => {
        shader.uniforms.uTime = timeUniform;
        shader.vertexShader = shader.vertexShader
          .replace("#include <common>", `#include <common>
attribute float aPhase;
uniform float uTime;`)
          .replace(
            "#include <begin_vertex>",
            `#include <begin_vertex>
            float wTip = pow(clamp(abs(position.z) / 0.5, 0.0, 1.0), 1.5);
            float fl = sin(uTime * ${flapFreq.toFixed(1)} * (0.85 + 0.3 * fract(aPhase * 0.37)) + aPhase);
            transformed.y += ${flapAmp.toFixed(3)} * wTip * fl;
            transformed.z *= 1.0 - 0.08 * wTip * max(fl, 0.0);`
          );
      };
      return mat;
    }

    function makeInstancedBirds(geo, map, count, opts) {
      const g = geo.clone();
      const phases = new Float32Array(count);
      for (let i = 0; i < count; i++) phases[i] = Math.random() * 100;
      g.setAttribute("aPhase", new THREE.InstancedBufferAttribute(phases, 1));
      const mesh = new THREE.InstancedMesh(g, makeBirdMat(map, opts), count);
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      mesh.frustumCulled = false;
      return mesh;
    }

    function makeParticles({ count, bounds, sizeRange, opacity = 0.4, soft = 0.6, fall = 0, wrap = 16 }) {
      const positions = new Float32Array(count * 3);
      const sizes = new Float32Array(count);
      const rands = new Float32Array(count);
      const [xmin, xmax, ymin, ymax, zmin, zmax] = bounds;
      for (let i = 0; i < count; i++) {
        positions[i * 3] = xmin + Math.random() * (xmax - xmin);
        positions[i * 3 + 1] = ymin + Math.random() * (ymax - ymin);
        positions[i * 3 + 2] = zmin + Math.random() * (zmax - zmin);
        sizes[i] = sizeRange[0] + Math.random() * (sizeRange[1] - sizeRange[0]);
        rands[i] = Math.random();
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
      geo.setAttribute("aSize", new THREE.BufferAttribute(sizes, 1));
      geo.setAttribute("aRand", new THREE.BufferAttribute(rands, 1));
      const mat = new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        fog: true,
        uniforms: THREE.UniformsUtils.merge([
          THREE.UniformsLib.fog,
          {
            uTime: timeUniform,
            uPixelRatio: { value: getDPR() },
            uViewportH: { value: window.innerHeight },
            uOpacity: { value: opacity },
            uSoft: { value: soft },
            uFall: { value: fall },
            uWrap: { value: wrap },
            uYMin: { value: ymin }
          }
        ]),
        vertexShader: `
          attribute float aSize;
          attribute float aRand;
          uniform float uTime, uPixelRatio, uViewportH, uFall, uWrap, uYMin;
          #include <fog_pars_vertex>
          void main() {
            vec3 pos = position;
            if (uFall > 0.0) {
              float fallDist = uFall * uTime * (0.4 + 0.6 * aRand);
              pos.y = uYMin + mod(pos.y - uYMin - fallDist, uWrap);
              pos.x += sin(uTime * 0.3 + aRand * 6.2831853) * 0.25 * uFall;
            }
            vec4 mvPosition = modelViewMatrix * vec4(pos, 1.0);
            gl_PointSize = aSize * (uViewportH * uPixelRatio * 0.5) / max(-mvPosition.z, 0.1);
            gl_Position = projectionMatrix * mvPosition;
            #include <fog_vertex>
          }
        `,
        fragmentShader: `
          uniform float uOpacity, uSoft;
          #include <fog_pars_fragment>
          void main() {
            float d = length(gl_PointCoord - 0.5) * 2.0;
            float alpha = 1.0 - smoothstep(1.0 - uSoft, 1.0, d);
            if (alpha <= 0.001) discard;
            gl_FragColor = vec4(vec3(0.93, 0.94, 0.96), alpha * uOpacity);
            #include <fog_fragment>
          }
        `
      });
      const pts = new THREE.Points(geo, mat);
      pts.frustumCulled = false;
      particleSystems.push(pts);
      return pts;
    }

    const _up = new THREE.Vector3(0, 1, 0);
    const _dir = new THREE.Vector3();
    const _zAxis = new THREE.Vector3();
    const _yAxis = new THREE.Vector3();
    const _basis = new THREE.Matrix4();
    const _pos = new THREE.Vector3();
    const _scl = new THREE.Vector3();
    function setBirdMat4(mesh, idx, pos, dir, scale) {
      _dir.copy(dir).normalize();
      _zAxis.crossVectors(_dir, _up);
      if (_zAxis.lengthSq() < 1e-6) _zAxis.set(0, 0, 1);
      else _zAxis.normalize();
      _yAxis.crossVectors(_zAxis, _dir).normalize();
      _basis.makeBasis(_dir, _yAxis, _zAxis);
      _scl.setScalar(scale);
      _basis.scale(_scl);
      _basis.setPosition(pos);
      mesh.setMatrixAt(idx, _basis);
    }

    function makeRig(cfg) {
      const cam = new THREE.PerspectiveCamera(45, 1, 0.1, 3000);
      cam.filmGauge = 100;
      const camPath = new THREE.CatmullRomCurve3(cfg.camPath.map((p) => new THREE.Vector3(...p)), false, "centripetal");
      const tgtPath = new THREE.CatmullRomCurve3(cfg.tgtPath.map((p) => new THREE.Vector3(...p)), false, "centripetal");
      const _eXY = new THREE.Euler(), _eZ = new THREE.Euler(), _qT = new THREE.Quaternion();
      return {
        cam,
        zTrans: cfg.zTrans || 0,
        update(camProg, t, aspect, s0, s1) {
          const fl = cfg.flStart + (cfg.flEnd - cfg.flStart) * camProg;
          cam.fov = THREE.MathUtils.radToDeg(2 * Math.atan(50 / Math.max(aspect, 1) / fl));
          cam.aspect = aspect;
          cam.updateProjectionMatrix();
          cam.position.copy(camPath.getPointAt(clamp(camProg, 0, 1)));
          cam.lookAt(tgtPath.getPointAt(clamp(camProg, 0, 1)));
          cam.translateZ(this.zTrans);
          cam.translateZ(-cfg.zOffset);
          _eXY.set(s0.y * 0.028, -s0.x * 0.028, 0, "XYZ");
          _qT.setFromEuler(_eXY);
          cam.quaternion.multiply(_qT);
          _eZ.set(0, 0, (s0.x - s1.x) * -0.055, "XYZ");
          _qT.setFromEuler(_eZ);
          cam.quaternion.multiply(_qT);
          cam.translateZ(cfg.zOffset);
          cam.updateMatrixWorld();
        }
      };
    }

    const dummyTex = new THREE.DataTexture(new Uint8Array([160, 162, 168, 255]), 1, 1);
    dummyTex.needsUpdate = true;
    const hasSkyTex = { value: 0 };
    const hasDawnTex = { value: 0 };

    // ---------- SCENE 1: THE VORTEX ----------
    const sec1 = new THREE.Scene();
    sec1.background = new THREE.Color("#1d1b1d");
    sec1.fog = new THREE.Fog("#55525a", 12, 42);
    sec1.add(new THREE.HemisphereLight("#f4f4f8", "#c9c8cf", 2.4));
    const s1Dir = new THREE.DirectionalLight("#ffffff", 1.4);
    s1Dir.position.set(0.3, 1, 0.2);
    sec1.add(s1Dir);

    const skyDiscMat = new THREE.ShaderMaterial({
      fog: false,
      depthWrite: false,
      uniforms: { uTime: timeUniform, uTex: { value: dummyTex }, uHasTex: hasSkyTex },
      vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: `
        varying vec2 vUv; uniform float uTime, uHasTex; uniform sampler2D uTex;
        void main() {
          vec2 c = (vUv - 0.5) / 0.13;
          float r = length(c), a = uTime * 0.01;
          vec2 tuv = (mat2(cos(a), -sin(a), sin(a), cos(a)) * c * 0.42) + 0.5;
          vec3 proc = vec3(0.56 + 0.14 * sin(tuv.x * 6.0) * cos(tuv.y * 6.0));
          vec3 sky = mix(proc, texture2D(uTex, tuv).rgb, uHasTex);
          vec3 col = pow(max(sky, vec3(0.0)), vec3(1.3)) * 0.8;
          col = mix(col, vec3(0.13, 0.125, 0.135), smoothstep(0.35, 1.25, r) * 0.85);
          gl_FragColor = vec4(col, 1.0);
        }
      `
    });
    const skyDisc1 = new THREE.Mesh(new THREE.PlaneGeometry(90, 90), skyDiscMat);
    skyDisc1.rotation.x = Math.PI / 2;
    sec1.add(skyDisc1);
    sec1.add(makeParticles({ count: isPhoneView() ? 1500 : 3000, bounds: [-10, 10, -16, 0, -10, 10], sizeRange: [0.022, 0.066], opacity: 0.352, soft: 0.6 }));

    const vortexCount = isPhoneView() ? 1000 : 2000;
    const loopPts = [];
    for (let i = 0; i < 8; i++) {
      const ang = (i / 8) * Math.PI * 2;
      loopPts.push(new THREE.Vector3(-0.1145 + Math.cos(ang) * 4.5, -6.0547, Math.sin(ang) * 4.5));
    }
    const vortexLoop = new THREE.CatmullRomCurve3(loopPts, true, "catmullrom", 0.85);
    const vSamples = 512, vPos = [], vTan = [], vNorm = [];
    for (let i = 0; i < vSamples; i++) {
      const u = i / vSamples;
      vPos.push(vortexLoop.getPointAt(u));
      const tg = vortexLoop.getTangentAt(u).normalize();
      vTan.push(tg);
      vNorm.push(new THREE.Vector3().crossVectors(tg, _up).normalize());
    }
    const vortexBirds = Array.from({ length: vortexCount }, () => ({
      start: Math.random(),
      speed: clamp(Math.random(), 0.5, 1),
      offN: (Math.random() * 2 - 1),
      offY: (Math.random() * 2 - 1) * 3.0,
      offT: (Math.random() * 2 - 1),
      scale: (0.3 + Math.random() * 0.7) * 0.78
    }));
    const fallbackGeo = createFallbackGooseGeo(THREE);
    let vortexMesh = makeInstancedBirds(fallbackGeo, null, vortexCount, { emissive: "#2a2a2e", flapAmp: 0.16, flapFreq: 13 });
    sec1.add(vortexMesh);

    const rig1 = makeRig({
      camPath: [[0, -16.1408, 0], [0, -7.9607, 0]],
      tgtPath: [[0, -9.3537, 0], [0, -0.5669, 0]],
      flStart: 80, flEnd: 80, zOffset: 16, zTrans: 3
    });

    // ---------- SCENE 2: THE MOON ----------
    const sec2 = new THREE.Scene();
    sec2.fog = new THREE.FogExp2("#1f1d20", 0.022);
    sec2.add(new THREE.AmbientLight("#ffffff", 0.25));
    const s2Dir = new THREE.DirectionalLight("#ffffff", 2.6);
    s2Dir.position.set(-2, 3, -6);
    sec2.add(s2Dir);

    const dome2 = new THREE.Mesh(
      new THREE.SphereGeometry(900, 32, 24),
      new THREE.ShaderMaterial({
        side: THREE.BackSide, depthWrite: false, fog: false,
        vertexShader: `varying vec3 vDir; void main(){ vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
        fragmentShader: `
          varying vec3 vDir;
          void main() {
            vec3 d = normalize(vDir);
            vec3 mid = vec3(0.1255, 0.1176, 0.1333), top = vec3(0.2275, 0.2157, 0.2392), bot = vec3(0.0588, 0.0549, 0.0627);
            vec3 col = d.y >= 0.0 ? mix(mid, top, smoothstep(0.0, 0.8, d.y)) : mix(mid, bot, smoothstep(0.0, 0.6, -d.y));
            col += vec3(0.1098, 0.1059, 0.1216) * pow(max(dot(d, normalize(vec3(0.0, 0.55, 1.0))), 0.0), 3.0);
            gl_FragColor = vec4(col, 1.0);
          }
        `
      })
    );
    sec2.add(dome2);

    const shafts2 = new THREE.Mesh(
      new THREE.PlaneGeometry(70, 50),
      new THREE.ShaderMaterial({
        transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false,
        uniforms: { uTime: timeUniform },
        vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
        fragmentShader: `
          varying vec2 vUv; uniform float uTime;
          void main() {
            vec2 p = vUv - vec2(0.5, 1.05);
            float a = atan(p.x, -p.y);
            float rays = pow(0.5 + 0.5 * sin(a * 23.0 + uTime * 0.15) * sin(a * 37.0 - uTime * 0.11 + 1.3), 3.0);
            float mask = smoothstep(1.05, 0.1, length(p)) * smoothstep(0.7, 0.0, abs(a));
            gl_FragColor = vec4(vec3(0.85, 0.86, 0.9) * rays * mask * 0.06, 1.0);
          }
        `
      })
    );
    shafts2.position.set(0, 4, 4);
    sec2.add(shafts2);

    const moonGroup = new THREE.Group();
    moonGroup.position.set(0, -4.7923, -17.8219);
    moonGroup.quaternion.set(-0.159, 0, 0, 0.9873);
    moonGroup.scale.setScalar(2.834);
    sec2.add(moonGroup);

    const moonMat = new THREE.MeshStandardMaterial({
      color: 0xbec0c6, roughness: 1, metalness: 0,
      emissive: new THREE.Color("#ffffff"), emissiveIntensity: 0.38
    });
    const moonMesh = new THREE.Mesh(new THREE.SphereGeometry(0.355, 64, 48), moonMat);
    moonGroup.add(moonMesh);

    const moonGlow = new THREE.Mesh(
      new THREE.PlaneGeometry(2.3 * 2.834, 2.3 * 2.834),
      new THREE.ShaderMaterial({
        transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false,
        vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
        fragmentShader: `
          varying vec2 vUv;
          void main() {
            float r = length(vUv - 0.5) * 2.0;
            float g = smoothstep(1.0, 0.33, r) * 0.45 + smoothstep(0.5, 0.33, r) * 0.25;
            gl_FragColor = vec4(vec3(0.92, 0.93, 0.96) * g * 0.34, 1.0);
          }
        `
      })
    );
    moonGlow.position.copy(moonGroup.position);
    sec2.add(moonGlow);
    sec2.add(makeParticles({ count: 100, bounds: [-7, 7, -11, 1, -26, -12], sizeRange: [0.2, 0.6], opacity: 0.42, soft: 0.85, fall: 0.35, wrap: 7 }));
    sec2.add(makeParticles({ count: 1200, bounds: [-10, 10, -12, 3, -30, -8], sizeRange: [0.015, 0.04], opacity: 0.35, soft: 0.5, fall: 0.5, wrap: 15 }));

    const shoalRaw = [
      [[3.9386, -4.3706, -20.5378], [0.2552, -6.0128, -20.299], [-4.2074, -6.1072, -19.7174]],
      [[-4.0513, -3.9438, -18.7252], [-2.2827, -3.2139, -17.2501], [0.4138, -4.7276, -13.6991]],
      [[0.8226, -3.8194, -13.3795], [3.2274, -3.8977, -15.9616], [4.6625, -5.4632, -18.9568]]
    ];
    const shoals2 = shoalRaw.map((pts, sIdx) => ({
      curve: new THREE.CatmullRomCurve3(pts.map((p) => new THREE.Vector3(...p)), false, "centripetal"),
      dur: 16 + Math.random() * 6,
      idx: sIdx,
      birds: Array.from({ length: 50 }, () => ({
        offN: (Math.random() * 2 - 1) * 0.5,
        offB: (Math.random() * 2 - 1) * 0.35,
        offT: (Math.random() * 2 - 1) * 0.6,
        jitter: (Math.random() * 2 - 1) * 0.06,
        scale: 0.22 + Math.random() * 0.12
      }))
    }));
    let shoalMesh2 = makeInstancedBirds(fallbackGeo, null, 150, { flapAmp: 0.14, flapFreq: 11 });
    sec2.add(shoalMesh2);

    const rig2 = makeRig({
      camPath: [[0, -4.7923, -23.277], [0.285, -3.8584, -22.0058], [0.8017, -3.729, -20.9838], [0.9678, -4.6098, -20.7366], [0.9688, -7.3717, -20.7359]],
      tgtPath: [[0, -4.7923, -17.8219], [0.5203, -4.4738, -17.8219], [1.2697, -4.4301, -17.8219], [1.6758, -4.8978, -17.8219], [1.7095, -5.8607, -17.8219], [1.7095, -8.4414, -17.8219]],
      flStart: 65, flEnd: 80, zOffset: 9.5
    });

    // ---------- SCENE 3: FROZEN DAWN ----------
    const sec3 = new THREE.Scene();
    sec3.add(new THREE.HemisphereLight("#f2efe9", "#6a6770", 2.2));
    const s3Dir = new THREE.DirectionalLight("#fff5e6", 1.5);
    s3Dir.position.set(0, 0.4, 1);
    sec3.add(s3Dir);

    const uSunUniform = { value: 0 };
    const domeColGLSL = `
      uniform sampler2D uDawn; uniform float uSun, uHasDawn;
      vec3 domeCol(vec3 dir, float sunK) {
        vec3 d = normalize(dir);
        float el = asin(clamp(d.y, -1.0, 1.0));
        float az = atan(d.x, d.z);
        float v = clamp((el - radians(-6.0)) / (radians(28.0) - radians(-6.0)), 0.0, 1.0);
        float u = 0.15 + abs(fract((0.5 + az / 2.3) * 0.5) * 2.0 - 1.0) * 0.7;
        vec3 proc = mix(vec3(0.55, 0.54, 0.56), vec3(0.3, 0.29, 0.31), smoothstep(0.0, 0.5, v));
        vec3 img = mix(proc, texture2D(uDawn, vec2(u, mix(0.6, 0.95, v))).rgb, uHasDawn);
        img = mix(img, vec3(0.3, 0.29, 0.31), smoothstep(radians(24.0), radians(55.0), el));
        vec3 sunDir = normalize(vec3(0.0, mix(-0.02, 0.06, uSun), 1.0));
        float s = max(dot(d, sunDir), 0.0);
        img += vec3(1.0, 0.97, 0.92) * (pow(s, 900.0) * 1.6 * sunK + pow(s, 60.0) * 0.25 + pow(s, 8.0) * 0.1) * mix(0.55, 1.0, uSun);
        return img * mix(0.78, 1.0, uSun);
      }
    `;

    const dome3Mat = new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: false,
      uniforms: { uDawn: { value: dummyTex }, uSun: uSunUniform, uHasDawn: hasDawnTex },
      vertexShader: `varying vec3 vDir; void main(){ vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: `varying vec3 vDir; ${domeColGLSL} void main(){ gl_FragColor = vec4(domeCol(vDir, 1.0), 1.0); }`
    });
    const dome3 = new THREE.Mesh(new THREE.SphereGeometry(1500, 32, 24), dome3Mat);
    sec3.add(dome3);

    const lakeMat = new THREE.ShaderMaterial({
      side: THREE.DoubleSide,
      uniforms: { uNoise: { value: dummyTex }, uDawn: { value: dummyTex }, uSun: uSunUniform, uHasDawn: hasDawnTex },
      vertexShader: `varying vec3 vWorldPos; void main(){ vec4 wp = modelMatrix * vec4(position, 1.0); vWorldPos = wp.xyz; gl_Position = projectionMatrix * viewMatrix * wp; }`,
      fragmentShader: `
        varying vec3 vWorldPos; uniform sampler2D uNoise; ${domeColGLSL}
        void main() {
          vec2 xz = vWorldPos.xz;
          float n1 = texture2D(uNoise, xz * 0.004).r;
          float n2 = texture2D(uNoise, xz * 0.021 + 0.3).r;
          float n3 = texture2D(uNoise, xz * 0.09).r;
          vec3 base = mix(vec3(0.43, 0.43, 0.46), vec3(0.78, 0.78, 0.8), n1 * 0.6 + n2 * 0.4);
          float cracks = smoothstep(0.02, 0.0, abs(n2 - 0.52)) * 0.5 + smoothstep(0.015, 0.0, abs(n3 - 0.5)) * 0.25;
          base = mix(base, vec3(0.93, 0.94, 0.96), clamp(cracks, 0.0, 1.0));
          float dist = length(cameraPosition - vWorldPos);
          vec3 V = normalize(vWorldPos - cameraPosition);
          vec3 col;
          if (gl_FrontFacing) {
            vec3 reflDir = normalize(reflect(V, vec3(0.0, 1.0, 0.0)) + vec3((n2 - 0.5) * 0.06, 0.0, (n3 - 0.5) * 0.06));
            float fresnel = 0.25 + 0.75 * pow(1.0 - max(-V.y, 0.0), 5.0);
            col = mix(base, domeCol(reflDir, 0.0), fresnel * 0.8);
            col = mix(col, domeCol(normalize(vec3(V.x, min(V.y, -0.02), V.z)), 0.0), smoothstep(250.0, 1400.0, dist));
          } else {
            col = mix(vec3(0.16, 0.155, 0.165), vec3(0.72, 0.72, 0.75) * (0.7 + 0.5 * n2), pow(max(V.y, 0.0), 1.2));
            col += vec3(0.93, 0.94, 0.96) * cracks * 0.8;
            col = mix(col, vec3(0.12, 0.115, 0.125), smoothstep(10.0, 120.0, dist));
          }
          gl_FragColor = vec4(col, 1.0);
        }
      `
    });
    const lake3 = new THREE.Mesh(new THREE.PlaneGeometry(4000, 4000), lakeMat);
    lake3.rotation.x = -Math.PI / 2;
    sec3.add(lake3);

    const underIceBox = new THREE.Mesh(new THREE.BoxGeometry(600, 300, 600), new THREE.MeshBasicMaterial({ color: "#121113", side: THREE.BackSide }));
    underIceBox.position.y = -150.5;
    sec3.add(underIceBox);

    sec3.add(makeParticles({ count: isPhoneView() ? 2500 : 5000, bounds: [-40, 40, -30, -0.5, -40, 60], sizeRange: [0.02, 0.07], opacity: 0.5, soft: 0.6 }));
    const snow3 = makeParticles({ count: 2500, bounds: [-60, 60, -2, 70, -40, 80], sizeRange: [0.05, 0.14], opacity: 0.45, soft: 0.6, fall: 1.2, wrap: 40 });
    sec3.add(snow3);

    const vPathsRaw = [
      [[-62.4246, 34.883, 36.2124], [-41.4013, 41.6774, 6.9572], [-6.7597, 39.4798, 35.2546], [-34.7444, 34.8221, 64.1752]],
      [[-2.5218, 45.2605, 90.0159], [27.4012, 49.1621, 48.127], [76.134, 47.9214, 88.2157], [36.516, 47.6197, 129.3197]]
    ];
    const vFlocks3 = vPathsRaw.map((pts, idx) => ({
      curve: new THREE.CatmullRomCurve3(pts.map((p) => new THREE.Vector3(...p)), true, "centripetal"),
      lapTime: 55 + Math.random() * 15,
      offset: idx * 0.5
    }));
    let vFlockMesh3 = makeInstancedBirds(fallbackGeo, null, 22, { flapAmp: 0.14, flapFreq: 10 });
    sec3.add(vFlockMesh3);

    const sunBillboard3 = new THREE.Mesh(
      new THREE.PlaneGeometry(430, 430),
      new THREE.ShaderMaterial({
        transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
        uniforms: { uTime: timeUniform, uSun: uSunUniform },
        vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
        fragmentShader: `
          varying vec2 vUv; uniform float uTime, uSun;
          void main() {
            vec2 p = vUv - 0.5; float r = length(p) * 2.0, a = atan(p.y, p.x);
            float rays = pow(0.5 + 0.5 * sin(a * 18.0 + uTime * 0.05) * sin(a * 29.0 - uTime * 0.04 + 2.0), 4.0);
            float g = (smoothstep(1.0, 0.0, r) * rays * 0.35 + smoothstep(0.5, 0.0, r) * 0.15) * mix(0.4, 1.0, uSun);
            gl_FragColor = vec4(vec3(1.0, 0.97, 0.92) * g * 0.8, 1.0);
          }
        `
      })
    );
    sec3.add(sunBillboard3);

    const rig3 = makeRig({
      camPath: [[0, 41.3504, -25], [0, -12.7566, -25]],
      tgtPath: [[0, 50.0032, 0], [0, -20.2228, 0]],
      flStart: 80, flEnd: 80, zOffset: 50
    });

    // ---------- SCENE 4: THE CREATURE PASS ----------
    const sec4 = new THREE.Scene();
    sec4.fog = new THREE.Fog("#2b292c", 6, 60);
    sec4.add(new THREE.HemisphereLight("#f1f2f6", "#9d9ba3", 2.5));
    const s4Dir = new THREE.DirectionalLight("#ffffff", 1.6);
    s4Dir.position.set(-0.4, 1, -0.6);
    sec4.add(s4Dir);

    const dome4 = new THREE.Mesh(
      new THREE.SphereGeometry(850, 32, 24),
      new THREE.ShaderMaterial({
        side: THREE.BackSide, depthWrite: false, fog: false,
        vertexShader: `varying vec3 vDir; void main(){ vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
        fragmentShader: `
          varying vec3 vDir;
          void main() {
            vec3 d = normalize(vDir);
            vec3 mid = vec3(0.2275, 0.2157, 0.2314), top = vec3(0.3725, 0.3569, 0.3765), bot = vec3(0.1098, 0.102, 0.1098);
            vec3 col = d.y >= 0.0 ? mix(mid, top, smoothstep(0.0, 0.8, d.y)) : mix(mid, bot, smoothstep(0.0, 0.6, -d.y));
            col += vec3(0.2275, 0.2196, 0.2353) * pow(max(dot(d, normalize(vec3(0.2, 0.35, 1.0))), 0.0), 4.0);
            gl_FragColor = vec4(col, 1.0);
          }
        `
      })
    );
    sec4.add(dome4);

    const cloud4Mat = new THREE.ShaderMaterial({
      side: THREE.BackSide, transparent: true, depthWrite: false, fog: false,
      uniforms: { uTime: timeUniform, uTex: { value: dummyTex }, uHasTex: hasSkyTex },
      vertexShader: `varying vec3 vDir; void main(){ vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: `
        varying vec3 vDir; uniform float uTime, uHasTex; uniform sampler2D uTex;
        void main() {
          vec3 d = normalize(vDir);
          vec2 cuv = d.xz / (abs(d.y) + 0.35) * 0.35 + 0.5 + vec2(uTime * 0.002, 0.0);
          vec3 col = mix(vec3(0.35), texture2D(uTex, cuv).rgb, uHasTex) * 0.62;
          float alpha = smoothstep(-0.05, 0.25, d.y) * 0.55 + smoothstep(0.05, -0.35, d.y) * 0.25;
          gl_FragColor = vec4(col, alpha);
        }
      `
    });
    const cloud4 = new THREE.Mesh(new THREE.SphereGeometry(800, 32, 24), cloud4Mat);
    sec4.add(cloud4);

    const owlsData = [
      [0.2293, -5.782, 0.121, 0, -0.866, 0, 0.5, 0.1302], [-2.4474, -4.9895, -1.0082, 0, -0.866, 0, 0.5, 0.1053],
      [-4.0729, -7.0073, -0.5384, 0, -0.866, 0, 0.5, 0.1165], [0.0943, -7.2004, -1.3249, 0, -0.866, 0, 0.5, 0.1216],
      [-2.7921, -6.1997, -2.9492, 0, -0.866, 0, 0.5, 0.1165], [-5.4375, -5.3861, -0.6226, 0, -0.866, 0, 0.5, 0.1053],
      [-0.2489, -5.3505, -2.7199, 0, -0.866, 0, 0.5, 0.07], [0.9414, -4.1919, -1.9893, 0, -0.866, 0, 0.5, 0.07],
      [-2.8148, -7.8463, -2.4112, 0, -0.866, 0, 0.5, 0.1165], [1.0631, -6.0137, -1.8668, 0, -0.866, 0, 0.5, 0.1216],
      [-2.2466, -5.405, 0.8027, 0, -0.866, 0, 0.5, 0.0577]
    ];
    const buntingsData = [
      [0, -5.7859, 24.6423, 0, -0.866, 0, 0.5, 0.2312], [-2.2518, -4.9732, 24.6505, 0, -0.866, 0, 0.5, 0.2312],
      [0.8212, -6.878, 22.9805, 0, -0.866, 0, 0.5, 0.2312], [-2.2213, -6.8306, 23.4943, 0, -0.866, 0, 0.5, 0.2069],
      [3.6298, -5.9894, 28.446, 0, -0.866, 0, 0.5, 0.2106], [1.1569, -4.2863, 28.9657, 0, -0.866, 0, 0.5, 0.316],
      [3.8022, -6.7705, 27.2957, 0, -0.866, 0, 0.5, 0.1524], [6.5491, -4.5357, 30.8806, 0, -0.866, 0, 0.5, 0.2067],
      [1.5946, -6.4361, 27.7526, 0, -0.866, 0, 0.5, 0.2312], [2.4595, -4.2909, 25.8272, 0, -0.866, 0, 0.5, 0.2312],
      [-2.5749, -6.195, 27.4209, 0, -0.866, 0, 0.5, 0.2312], [-4.9109, -5.4137, 28.3336, 0, -0.866, 0, 0.5, 0.1828],
      [-1.3317, -3.9771, 27.0224, 0, -0.866, 0, 0.5, 0.1971], [-1.4299, -7.7107, 29.5103, 0, -0.866, 0, 0.5, 0.2016],
      [-4.9688, -6.5413, 27.1204, 0, -0.866, 0, 0.5, 0.2696], [-5.171, -4.834, 24.7626, 0, -0.866, 0, 0.5, 0.2312]
    ];
    const geese4Data = [
      [0.1138, -5.7676, 12.7738, 0, 0.5, 0, 0.866, 1.9212], [1.4285, -4.6984, 12.6585, 0, 0.5, 0, 0.866, 1.9212],
      [-1.0139, -4.7221, 13.216, 0, 0.5, 0, 0.866, 1.9212], [-0.6342, -7.1794, 11.3642, 0, 0.5, 0, 0.866, 1.6552],
      [3.4916, -5.6152, 15.1383, 0, 0.5, 0, 0.866, 1.7686], [1.7018, -5.2768, 15.1899, 0, 0.5, 0, 0.866, 1.6598],
      [1.6132, -6.4381, 13.9864, 0, 0.5, 0, 0.866, 1.8559], [-0.7057, -6.598, 14.9674, 0, 0.5, 0, 0.866, 1.9212],
      [-2.8856, -5.6877, 14.9336, 0, 0.5, 0, 0.866, 1.3729], [-3.43, -6.4319, 13.5592, 0, 0.5, 0, 0.866, 1.9212],
      [0.0739, -3.7788, 16.3381, 0, 0.5, 0, 0.866, 1.7491], [1.6777, -4.7223, 9.3552, 0, 0.5, 0, 0.866, 1.6867],
      [-4.1761, -4.2918, 11.9982, 0, 0.5, 0, 0.866, 1.9212], [-2.3848, -5.2006, 10.2251, 0, 0.5, 0, 0.866, 1.9212],
      [2.9686, -5.0278, 11.6784, 0, 0.5, 0, 0.866, 2.2222], [3.0857, -6.671, 12.7267, 0, 0.5, 0, 0.866, 1.8673]
    ];

    function buildStaticGroup(geo, map, list, scaleMul, flapAmp, flapFreq, glide, extraTurnY) {
      const mesh = makeInstancedBirds(geo, map, list.length, { flapAmp, flapFreq, transparent: true, depthWrite: false });
      sec4.add(mesh);
      const turnQ = new THREE.Quaternion().setFromAxisAngle(_up, Math.PI);
      const items = list.map((row) => {
        const basePos = new THREE.Vector3(row[0], row[1], row[2]);
        const q = new THREE.Quaternion(row[3], row[4], row[5], row[6]);
        if (extraTurnY) q.multiply(turnQ);
        const heading = new THREE.Vector3(1, 0, 0).applyQuaternion(q).normalize();
        return { basePos, q, heading, scale: row[7] * scaleMul, phase: Math.random() * Math.PI * 2, glide };
      });
      return { mesh, items };
    }

    let owlsGrp = buildStaticGroup(fallbackGeo, null, owlsData, 14, 0.035, 2.2, 0.25, true);
    let buntingsGrp = buildStaticGroup(fallbackGeo, null, buntingsData, 1.7, 0.2, 24, 0.12, true);
    let geese4Grp = buildStaticGroup(fallbackGeo, null, geese4Data, 0.33, 0.13, 10, 0.2, false);

    const crystalSprites = [];
    const scatteredCrystals = [];
    for (let i = 0; i < 47; i++) {
      const mat = new THREE.SpriteMaterial({ map: dummyTex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0 });
      const sp = new THREE.Sprite(mat);
      if (i === 0) {
        sp.scale.setScalar(2.6);
        sp.position.set(0, -6, 39.6839);
      } else {
        const z = 30 + Math.random() * 50;
        const ang = Math.random() * Math.PI * 2;
        const rad = (0.9 + Math.random() * 3.6) * ((z - 22) / 25);
        const baseY = -6 + Math.sin(ang) * rad * 0.7;
        sp.scale.setScalar(0.2 + Math.random() * 0.55);
        sp.position.set(Math.cos(ang) * rad, baseY, z);
        scatteredCrystals.push({ sp, baseY, spin: (Math.random() < 0.5 ? -1 : 1) * (0.05 + Math.random() * 0.1), bobPhase: Math.random() * Math.PI * 2 });
      }
      sec4.add(sp);
      crystalSprites.push({ sp, q: i % 4 });
    }

    const motes4 = makeParticles({ count: 3000, bounds: [-8, 8, -12, 0, -6, 62], sizeRange: [0.01, 0.035], opacity: 0.32, soft: 0.6 });
    sec4.add(motes4);

    const windCount = 130;
    const windPos = new Float32Array(windCount * 6);
    for (let i = 0; i < windCount; i++) {
      const x = (Math.random() * 2 - 1) * 10, y = -12 + Math.random() * 12, z = -6 + Math.random() * 68, len = 1.5 + Math.random() * 3.5;
      windPos[i * 6] = x; windPos[i * 6 + 1] = y; windPos[i * 6 + 2] = z;
      windPos[i * 6 + 3] = x; windPos[i * 6 + 4] = y; windPos[i * 6 + 5] = z + len;
    }
    const windGeo = new THREE.BufferGeometry();
    windGeo.setAttribute("position", new THREE.BufferAttribute(windPos, 3));
    const windMat = new THREE.LineBasicMaterial({ color: "#d3d5db", transparent: true, opacity: 0.12 });
    const windLines = new THREE.LineSegments(windGeo, windMat);
    sec4.add(windLines);

    const rig4 = makeRig({
      camPath: [
        [0, -6, 55.1432], [0, -6, -0.0855], [0, -6, -1.8722],
        [-1.2914, -5.9606, -2.3088], [-1.7217, -5.921, -1.4372], [-1.5363, -5.8354, -0.1971],
        [-0.7147, -5.675, 0.7562], [0.1514, -5.5373, 1.1893], [2.1304, -5.4238, 1.3347],
        [2.9056, -7.2787, 1.0157], [2.9056, -10.0813, 1.0157]
      ],
      tgtPath: [[0, -6, 61.9111], [0, -6, 56.8927], [0, -6, 16.9843], [0, -6, 5.7415], [0, -6, 0.0024]],
      flStart: 80, flEnd: 80, zOffset: 5
    });

    const scenes = [sec1, sec2, sec3, sec4];
    const rigs = [rig1, rig2, rig3, rig4];
    const vignettes = [0, 0.2, 0.45, 0.55];

    // ---------- RENDER TARGETS, TRANSITIONS, FLUID & FINAL PASS ----------
    const glCtx = globeRenderer.getContext();
    const canColorFloat = globeRenderer.capabilities && globeRenderer.capabilities.isWebGL2
      ? !!(glCtx.getExtension("EXT_color_buffer_float") || glCtx.getExtension("EXT_color_buffer_half_float"))
      : !!glCtx.getExtension("EXT_color_buffer_half_float");
    const rtType = canColorFloat ? THREE.HalfFloatType : THREE.UnsignedByteType;
    let rtW = Math.max(1, Math.floor(window.innerWidth * getDPR()));
    let rtH = Math.max(1, Math.floor(window.innerHeight * getDPR()));
    const rtOpts = { type: rtType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: true };
    const rtA = new THREE.WebGLRenderTarget(rtW, rtH, rtOpts);
    const rtB = new THREE.WebGLRenderTarget(rtW, rtH, rtOpts);
    const rtComp = new THREE.WebGLRenderTarget(rtW, rtH, rtOpts);

    const fAspect = window.innerWidth / Math.max(1, window.innerHeight);
    const fW = fAspect >= 1 ? Math.round(256 * fAspect) : 256;
    const fH = fAspect >= 1 ? 256 : Math.round(256 / fAspect);
    const fOpts = { type: rtType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false };
    let velA = new THREE.WebGLRenderTarget(fW, fH, fOpts);
    let velB = new THREE.WebGLRenderTarget(fW, fH, fOpts);
    const divRT = new THREE.WebGLRenderTarget(fW, fH, fOpts);
    let presA = new THREE.WebGLRenderTarget(fW, fH, fOpts);
    let presB = new THREE.WebGLRenderTarget(fW, fH, fOpts);
    const texelSize = new THREE.Vector2(1 / fW, 1 / fH);

    const quadScene = new THREE.Scene();
    const quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    const quadMesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), null);
    quadScene.add(quadMesh);

    const trans1Mat = new THREE.ShaderMaterial({
      uniforms: { uFrom: { value: rtA.texture }, uTo: { value: rtB.texture }, uProgress: { value: 0 }, uAspect: uAspect },
      vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position, 1.0); }`,
      fragmentShader: `
        varying vec2 vUv; uniform sampler2D uFrom, uTo; uniform float uProgress, uAspect;
        void main() {
          vec4 from = texture2D(uFrom, vUv), to = texture2D(uTo, vUv);
          vec2 d = vUv - 0.5; d.x *= uAspect;
          float radius = mix(-0.4, length(vec2(0.5)) * max(uAspect, 1.0) + 0.4, uProgress);
          float lum = dot(from.rgb, vec3(0.299, 0.587, 0.114));
          float softness = 0.4 - (1.0 - lum) * 0.3;
          gl_FragColor = mix(from, to, 1.0 - smoothstep(radius - softness, radius + softness, length(d)));
        }
      `
    });

    const trans2Mat = new THREE.ShaderMaterial({
      uniforms: { uFrom: { value: rtA.texture }, uTo: { value: rtB.texture }, uProgress: { value: 0 } },
      vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position, 1.0); }`,
      fragmentShader: `
        varying vec2 vUv; uniform sampler2D uFrom, uTo; uniform float uProgress;
        void main() {
          vec4 from = texture2D(uFrom, vUv), to = texture2D(uTo, vUv);
          vec2 mirrorUV = vec2(-(1.0 - vUv.x), vUv.y);
          float angle = mix(0.23, 0.0, clamp(uProgress, 0.0, 0.98) / 0.98);
          vec2 coords = mat2(cos(angle), -sin(angle), sin(angle), cos(angle)) * mirrorUV;
          gl_FragColor = mix(from, to, 1.0 - smoothstep(-0.001, 0.001, coords.y - uProgress));
        }
      `
    });

    const trans3Origin = new THREE.Vector2(0.5, 0.58);
    const trans3Mat = new THREE.ShaderMaterial({
      uniforms: { uFrom: { value: rtA.texture }, uTo: { value: rtB.texture }, uProgress: { value: 0 }, uAspect: uAspect, uTime: timeUniform, uOrigin: { value: trans3Origin } },
      vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position, 1.0); }`,
      fragmentShader: `
        varying vec2 vUv; uniform sampler2D uFrom, uTo; uniform float uProgress, uAspect, uTime; uniform vec2 uOrigin;
        void main() {
          vec2 d = vUv - uOrigin;
          float dist = length(vec2(d.x * uAspect, d.y));
          float r = uProgress * 1.45 * max(uAspect, 1.0);
          float mask = smoothstep(r - 0.06, r - 0.03, dist);
          vec2 fromUv = uOrigin + d * mix(1.0, 0.5, uProgress);
          vec4 from = texture2D(uFrom, clamp(fromUv, 0.0, 1.0));
          float pinch = mix(0.6, 0.0, clamp((uProgress - 0.35) / 0.65, 0.0, 1.0));
          float n = sin(vUv.x * 10.0 + uTime * 1.793) * sin(vUv.y * 10.0 - uTime * 1.793) * 0.217 * pinch;
          float len = max(dist, 0.0001);
          float pinchFactor = 1.0 - (pinch + n) * pow(clamp(1.0 - dist / max(r, 0.001), 0.0, 1.0), 2.0);
          float zoomScale = mix(mix(0.62, 1.0, uProgress), 1.0, clamp(dist / max(r * 0.457, 0.001), 0.0, 1.0));
          float amp = 0.01 * smoothstep(0.0, 0.2, uProgress) * (1.0 - smoothstep(0.7, 1.0, uProgress));
          float rip = cos(len * 20.0 - uTime * 6.0 + mix(10.0, 0.0, clamp(uProgress / 0.5, 0.0, 1.0))) * amp * smoothstep(r + 0.02, r - 0.1, dist);
          vec2 toUv = uOrigin + d * pinchFactor * zoomScale + (d / len) * rip;
          vec4 to = texture2D(uTo, clamp(toUv, 0.0, 1.0));
          gl_FragColor = mix(from, to, 1.0 - mask);
        }
      `
    });

    const splatMat = new THREE.ShaderMaterial({
      uniforms: { uTarget: { value: null }, uPoint: { value: new THREE.Vector2() }, uForce: { value: new THREE.Vector2() }, uRadius: { value: 0.055 }, uAspect: uAspect },
      vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position, 1.0); }`,
      fragmentShader: `
        varying vec2 vUv; uniform sampler2D uTarget; uniform vec2 uPoint, uForce; uniform float uRadius, uAspect;
        void main() {
          vec2 p = vUv - uPoint; p.x *= uAspect;
          float splat = exp(-dot(p, p) / (uRadius * uRadius));
          gl_FragColor = vec4(texture2D(uTarget, vUv).xy + splat * uForce, 0.0, 1.0);
        }
      `
    });
    const divMat = new THREE.ShaderMaterial({
      uniforms: { uVel: { value: null }, uTexel: { value: texelSize } },
      vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position, 1.0); }`,
      fragmentShader: `
        varying vec2 vUv; uniform sampler2D uVel; uniform vec2 uTexel;
        void main() {
          float L = texture2D(uVel, vUv - vec2(uTexel.x, 0.0)).x, R = texture2D(uVel, vUv + vec2(uTexel.x, 0.0)).x;
          float B = texture2D(uVel, vUv - vec2(0.0, uTexel.y)).y, T = texture2D(uVel, vUv + vec2(0.0, uTexel.y)).y;
          gl_FragColor = vec4(0.5 * (R - L + T - B), 0.0, 0.0, 1.0);
        }
      `
    });
    const presMat = new THREE.ShaderMaterial({
      uniforms: { uPres: { value: null }, uDiv: { value: null }, uTexel: { value: texelSize } },
      vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position, 1.0); }`,
      fragmentShader: `
        varying vec2 vUv; uniform sampler2D uPres, uDiv; uniform vec2 uTexel;
        void main() {
          float L = texture2D(uPres, vUv - vec2(uTexel.x, 0.0)).x, R = texture2D(uPres, vUv + vec2(uTexel.x, 0.0)).x;
          float B = texture2D(uPres, vUv - vec2(0.0, uTexel.y)).x, T = texture2D(uPres, vUv + vec2(0.0, uTexel.y)).x;
          gl_FragColor = vec4(((L + R + B + T - texture2D(uDiv, vUv).x) * 0.25) * 0.991, 0.0, 0.0, 1.0);
        }
      `
    });
    const gradSubMat = new THREE.ShaderMaterial({
      uniforms: { uPres: { value: null }, uVel: { value: null }, uTexel: { value: texelSize } },
      vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position, 1.0); }`,
      fragmentShader: `
        varying vec2 vUv; uniform sampler2D uPres, uVel; uniform vec2 uTexel;
        void main() {
          float L = texture2D(uPres, vUv - vec2(uTexel.x, 0.0)).x, R = texture2D(uPres, vUv + vec2(uTexel.x, 0.0)).x;
          float B = texture2D(uPres, vUv - vec2(0.0, uTexel.y)).x, T = texture2D(uPres, vUv + vec2(0.0, uTexel.y)).x;
          gl_FragColor = vec4(texture2D(uVel, vUv).xy - 0.5 * vec2(R - L, T - B), 0.0, 1.0);
        }
      `
    });
    const advectMat = new THREE.ShaderMaterial({
      uniforms: { uVel: { value: null }, uTexel: { value: texelSize }, uDt: { value: 0.016 } },
      vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position, 1.0); }`,
      fragmentShader: `
        varying vec2 vUv; uniform sampler2D uVel; uniform vec2 uTexel; uniform float uDt;
        void main() {
          vec2 v = texture2D(uVel, vUv).xy;
          gl_FragColor = vec4(texture2D(uVel, clamp(vUv - uDt * v * uTexel * 60.0, 0.0, 1.0)).xy * 0.969, 0.0, 1.0);
        }
      `
    });

    const finalMat = new THREE.ShaderMaterial({
      uniforms: { uScene: { value: rtA.texture }, uVel: { value: velA.texture }, uVignette: { value: 0 }, uTime: timeUniform },
      vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position, 1.0); }`,
      fragmentShader: `
        varying vec2 vUv; uniform sampler2D uScene, uVel; uniform float uVignette, uTime;
        float hash12(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
        vec3 softLight(vec3 base, vec3 blend) {
          vec3 d = 2.0 * base * blend + base * base * (1.0 - 2.0 * blend);
          vec3 l = sqrt(base) * (2.0 * blend - 1.0) + 2.0 * base * (1.0 - blend);
          return mix(d, l, step(0.5, blend));
        }
        void main() {
          vec2 vel = texture2D(uVel, vUv).xy;
          float vLen = length(vel);
          vec2 velDir = vLen > 0.0001 ? vel / vLen : vec2(0.0);
          float vClamped = min(vLen, 1.0);
          vec2 uv = vUv - velDir * vClamped * 0.025;
          vec2 d = uv - 0.5; float d2 = dot(d, d);
          vec3 accum = vec3(0.0), wSum = vec3(0.0);
          for (int k = 0; k < 5; k++) {
            float t = float(k) / 4.0;
            vec2 suv = 0.5 + d * (1.0 + (-0.032 * 1.46) * d2 * t);
            vec3 w = vec3(1.0 - t, 1.0 - abs(t - 0.5) * 2.0, t);
            accum += texture2D(uScene, clamp(suv, 0.0, 1.0)).rgb * w;
            wSum += w;
          }
          vec3 col = accum / wSum + vClamped * 0.04;
          col = pow(max(col, vec3(0.0)), vec3(1.0 / 2.2));
          float vig = smoothstep(0.85, 0.2, length(vUv - 0.5) * 1.15);
          col = mix(vec3(0.055, 0.051, 0.059), col, mix(1.0, vig, uVignette));
          float n = hash12(vUv * 1000.0 + fract(uTime * 17.3) * 100.0);
          col = mix(col, softLight(col, vec3(n)), 0.152);
          gl_FragColor = vec4(col, 1.0);
        }
      `
    });

    function renderPass(mat, target) {
      quadMesh.material = mat;
      globeRenderer.setRenderTarget(target);
      globeRenderer.render(quadScene, quadCam);
    }

    // Load all textures & GLB models asynchronously without blocking frame 1
    const texLoader = new THREE.TextureLoader();
    texLoader.setCrossOrigin("anonymous");
    const loadTexAsync = (url, cb) => texLoader.load(url, (tex) => {
      if ("colorSpace" in tex && THREE.SRGBColorSpace) tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = 4;
      cb(tex);
    }, undefined, () => {});

    loadTexAsync("https://images.higgs.ai/?default=1&output=webp&url=https%3A%2F%2Fd8j0ntlcm91z4.cloudfront.net%2Fuser_38xzZboKViGWJOttwIXH07lWA1P%2Fhf_20261204_095523_42e38021-e282-4bb1-9303-f7ee82c85b4a.png&w=1536&q=85", (tex) => {
      tex.wrapS = THREE.MirroredRepeatWrapping;
      tex.wrapT = THREE.MirroredRepeatWrapping;
      skyDiscMat.uniforms.uTex.value = tex;
      lakeMat.uniforms.uNoise.value = tex;
      cloud4Mat.uniforms.uTex.value = tex;
      hasSkyTex.value = 1;
    });
    loadTexAsync("https://images.higgs.ai/?default=1&output=webp&url=https%3A%2F%2Fd8j0ntlcm91z4.cloudfront.net%2Fuser_38xzZboKViGWJOttwIXH07lWA1P%2Fhf_20261204_095521_f376c2d9-751b-4b1a-a09d-8c84ee677b5f.png&w=2048&q=85", (tex) => {
      moonMat.map = tex;
      moonMat.emissiveMap = tex;
      moonMat.needsUpdate = true;
    });
    loadTexAsync("https://images.higgs.ai/?default=1&output=webp&url=https%3A%2F%2Fd8j0ntlcm91z4.cloudfront.net%2Fuser_38xzZboKViGWJOttwIXH07lWA1P%2Fhf_20261204_095524_28275d06-1b89-4b33-b2a0-6b9ffaf2b33b.png&w=1080&q=85", (tex) => {
      tex.wrapS = THREE.MirroredRepeatWrapping;
      dome3Mat.uniforms.uDawn.value = tex;
      lakeMat.uniforms.uDawn.value = tex;
      hasDawnTex.value = 1;
    });
    loadTexAsync("https://images.higgs.ai/?default=1&output=webp&url=https%3A%2F%2Fd8j0ntlcm91z4.cloudfront.net%2Fuser_38xzZboKViGWJOttwIXH07lWA1P%2Fhf_20261204_095527_80891eb5-dcaa-4e09-8837-1085b8aca7af.png&w=1024&q=85", (tex) => {
      const quads = [0, 1, 2, 3].map((q) => {
        const t = tex.clone();
        t.needsUpdate = true;
        t.repeat.set(0.5, 0.5);
        t.offset.set((q % 2) * 0.5, Math.floor(q / 2) * 0.5);
        return t;
      });
      crystalSprites.forEach((cs) => {
        cs.sp.material.map = quads[cs.q];
        cs.sp.material.opacity = 1;
        cs.sp.material.needsUpdate = true;
      });
    });

    if (gltfMod && gltfMod.GLTFLoader) {
      const gltfLoader = new gltfMod.GLTFLoader();
      gltfLoader.setCrossOrigin("anonymous");
      if (meshoptMod && meshoptMod.MeshoptDecoder) gltfLoader.setMeshoptDecoder(meshoptMod.MeshoptDecoder);
      const loadBirdAsync = (url, isOwl, cb) => gltfLoader.load(url, (gltf) => {
        let srcMesh = null;
        gltf.scene.traverse((ch) => { if (ch.isMesh && !srcMesh) srcMesh = ch; });
        if (!srcMesh) return;
        const geo = convertBirdGeometry(THREE, srcMesh, isOwl);
        const map = srcMesh.material && srcMesh.material.map ? srcMesh.material.map : null;
        if (map) {
          if ("colorSpace" in map && THREE.SRGBColorSpace) map.colorSpace = THREE.SRGBColorSpace;
          map.anisotropy = 4;
        }
        cb(geo, map);
      }, undefined, () => {});

      loadBirdAsync("https://cdn.jsdelivr.net/gh/MahumSamar/sky-creatures-models@v1/goose-vortex.glb", false, (geo, map) => {
        sec1.remove(vortexMesh);
        vortexMesh = makeInstancedBirds(geo, map, vortexCount, { emissive: "#2a2a2e", flapAmp: 0.16, flapFreq: 13 });
        sec1.add(vortexMesh);
      });
      loadBirdAsync("https://cdn.jsdelivr.net/gh/MahumSamar/sky-creatures-models@v1/goose-low.glb", false, (geo, map) => {
        sec2.remove(shoalMesh2);
        shoalMesh2 = makeInstancedBirds(geo, map, 150, { flapAmp: 0.14, flapFreq: 11 });
        sec2.add(shoalMesh2);
        sec3.remove(vFlockMesh3);
        vFlockMesh3 = makeInstancedBirds(geo, map, 22, { flapAmp: 0.14, flapFreq: 10 });
        sec3.add(vFlockMesh3);
        sec4.remove(geese4Grp.mesh);
        geese4Grp = buildStaticGroup(geo, map, geese4Data, 0.33, 0.13, 10, 0.2, false);
      });
      loadBirdAsync("https://cdn.jsdelivr.net/gh/MahumSamar/sky-creatures-models@v1/bunting.glb", false, (geo, map) => {
        sec4.remove(buntingsGrp.mesh);
        buntingsGrp = buildStaticGroup(geo, map, buntingsData, 1.7, 0.2, 24, 0.12, true);
      });
      loadBirdAsync("https://cdn.jsdelivr.net/gh/MahumSamar/sky-creatures-models@v1/owl.glb", true, (geo, map) => {
        sec4.remove(owlsGrp.mesh);
        owlsGrp = buildStaticGroup(geo, map, owlsData, 14, 0.035, 2.2, 0.25, true);
      });
    }

    // Virtual scroll/swipe progress across all 4 scenes + 3 transitions (0..1)
    let targetP = 0.0;
    let currentP = 0.0;
    const pointerGL = new THREE.Vector2(0, 0);
    const smooth0 = new THREE.Vector2(0, 0);
    const smooth1 = new THREE.Vector2(0, 0);
    const pendingSplats = [];
    let lastPX = null, lastPY = null;
    let moonSpin = 0, moonDragVel = 0;

    introEl.addEventListener("wheel", (e) => {
      if (globePaused) return;
      e.preventDefault();
      targetP = clamp(targetP + e.deltaY * 0.00045, 0, 1);
    }, { passive: false });

    let quickTapTimes = [];
    function advanceIntroScene() {
      const stops = [0.06, 0.34, 0.63, 0.90];
      const curIdx = targetP < 0.20 ? 0 : targetP < 0.50 ? 1 : targetP < 0.76 ? 2 : 3;
      targetP = stops[(curIdx + 1) % stops.length];
    }

    introEl.addEventListener("pointerdown", (e) => {
      if (globePaused || e.target.closest("#enterAppBtn, .intro-dot")) return;
      if (e.pointerType !== "touch") {
        const now = Date.now();
        quickTapTimes = quickTapTimes.filter((t) => now - t <= 1000);
        quickTapTimes.push(now);
        if (quickTapTimes.length >= 3) {
          quickTapTimes = [];
          advanceIntroScene();
        }
      }
      lastPX = e.clientX;
      lastPY = e.clientY;
      const w = window.innerWidth, h = window.innerHeight;
      pendingSplats.push({ x: e.clientX / w, y: 1 - e.clientY / h, fx: 0, fy: 18 });
      pendingSplats.push({ x: e.clientX / w, y: 1 - e.clientY / h, fx: 18, fy: 0 });
    }, { passive: true });

    introEl.addEventListener("pointermove", (e) => {
      if (globePaused) return;
      const w = window.innerWidth, h = window.innerHeight;
      pointerGL.set((e.clientX / w) * 2 - 1, -(e.clientY / h) * 2 + 1);
      if (lastPX !== null) {
        const dx = e.clientX - lastPX, dy = e.clientY - lastPY;
        moonDragVel += dx * 0.0004;
        pendingSplats.push({ x: e.clientX / w, y: 1 - e.clientY / h, fx: (dx / w) * 520, fy: (-dy / h) * 520 });
      }
      lastPX = e.clientX;
      lastPY = e.clientY;
    }, { passive: true });

    const sceneStops = [0.06, 0.34, 0.63, 0.90];
    let lastThreeFingerAt = 0;

    introEl.addEventListener("touchstart", (e) => {
      if (globePaused || !e.touches || !e.touches[0] || e.target.closest("#enterAppBtn, .intro-dot")) return;
      if (e.touches.length === 3) {
        const now = Date.now();
        if (now - lastThreeFingerAt > 450) {
          lastThreeFingerAt = now;
          const curIdx = targetP < 0.20 ? 0 : targetP < 0.50 ? 1 : targetP < 0.76 ? 2 : 3;
          const nextIdx = (curIdx + 1) % sceneStops.length;
          targetP = sceneStops[nextIdx];
        }
        return;
      }
      lastPX = e.touches[0].clientX;
      lastPY = e.touches[0].clientY;
    }, { passive: true });

    introEl.addEventListener("touchmove", (e) => {
      if (globePaused || !e.touches || !e.touches[0] || e.touches.length >= 3) return;
      const ty = e.touches[0].clientY;
      const tx = e.touches[0].clientX;
      const w = window.innerWidth, h = window.innerHeight;
      pointerGL.set((tx / w) * 2 - 1, -(ty / h) * 2 + 1);
      if (lastPX !== null) {
        const dx = tx - lastPX, dy = ty - lastPY;
        moonDragVel += dx * 0.0004;
        pendingSplats.push({ x: tx / w, y: 1 - ty / h, fx: (dx / w) * 600, fy: (-dy / h) * 600 });
      }
      lastPX = tx;
      lastPY = ty;
    }, { passive: true });

    introEl.addEventListener("pointerup", () => { lastPX = null; lastPY = null; }, { passive: true });
    introEl.addEventListener("touchend", () => { lastPX = null; lastPY = null; }, { passive: true });

    const dotBtns = Array.from(introEl.querySelectorAll(".intro-dot"));
    dotBtns.forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        targetP = parseFloat(btn.dataset.sceneP || "0");
      });
    });

    globeRenderer._rtA = rtA;
    globeRenderer._rtB = rtB;
    globeRenderer._rtComp = rtComp;
    globeRenderer._particleSystems = particleSystems;
    globeRenderer._rigs = rigs;
    resizeGlobe();

    const _pos2 = new THREE.Vector3(), _scl2 = new THREE.Vector3(), _basis2 = new THREE.Matrix4();
    let lastNow = performance.now();
    let prevCam2 = 0;

    function animateScene(idx, camProg, t, dtMs) {
      if (idx === 0) {
        for (let i = 0; i < vortexCount; i++) {
          const b = vortexBirds[i];
          const u = fract(b.start + t * 0.1 * b.speed);
          const fIdx = u * vSamples, i0 = Math.floor(fIdx) % vSamples, i1 = (i0 + 1) % vSamples, a = fIdx - Math.floor(fIdx);
          _pos2.copy(vPos[i0]).lerp(vPos[i1], a);
          const tg = _dir.copy(vTan[i0]).lerp(vTan[i1], a).normalize();
          _pos2.addScaledVector(vNorm[i0], b.offN);
          _pos2.y += b.offY;
          _pos2.addScaledVector(tg, b.offT);
          setBirdMat4(vortexMesh, i, _pos2, tg, b.scale);
        }
        vortexMesh.instanceMatrix.needsUpdate = true;
      } else if (idx === 1) {
        rig2.zTrans = 2.5 * (1 - clamp(camProg / 0.3, 0, 1));
        dome2.position.copy(rig2.cam.position);
        moonGlow.lookAt(rig2.cam.position);
        const dCam = camProg - prevCam2;
        prevCam2 = camProg;
        moonSpin += 1e-4 * Math.PI * 2 * Math.min(1 + Math.abs(dCam) * 3000, 13.043) * (dtMs / 16) + moonDragVel;
        moonDragVel *= 0.92;
        moonMesh.rotation.y = moonSpin;
        let bi = 0;
        const bN = new THREE.Vector3(), bB = new THREE.Vector3();
        for (const sh of shoals2) {
          const baseU = fract(t / sh.dur + sh.idx * 0.33);
          for (const b of sh.birds) {
            const u = clamp(baseU + b.jitter, 0, 1);
            const fade = Math.min(clamp(u / 0.08, 0, 1), clamp((1 - u) / 0.08, 0, 1));
            const p = sh.curve.getPointAt(u), tg = sh.curve.getTangentAt(u).normalize();
            bN.crossVectors(tg, _up).normalize();
            bB.crossVectors(bN, tg).normalize();
            p.addScaledVector(bN, b.offN).addScaledVector(bB, b.offB).addScaledVector(tg, b.offT);
            setBirdMat4(shoalMesh2, bi++, p, tg, b.scale * fade);
          }
        }
        shoalMesh2.instanceMatrix.needsUpdate = true;
      } else if (idx === 2) {
        uSunUniform.value = smoothstep(0, 0.7, camProg);
        dome3.position.copy(rig3.cam.position);
        snow3.visible = rig3.cam.position.y > -2;
        sunBillboard3.visible = rig3.cam.position.y > 0;
        if (sunBillboard3.visible) {
          const sunDir = new THREE.Vector3(0, THREE.MathUtils.lerp(-0.02, 0.06, uSunUniform.value), 1).normalize();
          sunBillboard3.position.copy(rig3.cam.position).addScaledVector(sunDir, 1400);
          sunBillboard3.lookAt(rig3.cam.position);
        }
        let vi = 0;
        const sVec = new THREE.Vector3();
        for (const fl of vFlocks3) {
          const lu = fract(t / fl.lapTime + fl.offset);
          for (let i = 0; i < 11; i++) {
            const rank = Math.ceil(i / 2), side = i === 0 ? 0 : (i % 2 === 1 ? 1 : -1);
            const u = fract(lu - rank * 0.008);
            const p = fl.curve.getPointAt(u), tg = fl.curve.getTangentAt(u).normalize();
            sVec.crossVectors(tg, _up).normalize();
            p.addScaledVector(tg, -rank * 1.5).addScaledVector(sVec, side * rank * 1.6);
            setBirdMat4(vFlockMesh3, vi++, p, tg, 1.55);
          }
        }
        vFlockMesh3.instanceMatrix.needsUpdate = true;
      } else if (idx === 3) {
        dome4.position.copy(rig4.cam.position);
        cloud4.position.copy(rig4.cam.position);
        const rev = (st) => 0.5 - 0.5 * Math.cos(Math.PI * clamp((camProg - st) / 0.08, 0, 1));
        const rP = rev(0.20), rB = rev(0.28), rG = rev(0.48), rO = rev(0.68);
        motes4.material.uniforms.uOpacity.value = 0.32 * rP;
        windMat.opacity = 0.12 * rP;
        windLines.position.z = -((t * 0.8) % 8);
        const upd = (grp, op) => {
          grp.mesh.visible = op > 0.001;
          grp.mesh.material.opacity = op;
          grp.mesh.material.depthWrite = op > 0.98;
          if (!grp.mesh.visible) return;
          for (let i = 0; i < grp.items.length; i++) {
            const it = grp.items[i];
            _pos2.copy(it.basePos).addScaledVector(it.heading, Math.sin(t * 0.35 + it.phase) * it.glide);
            _pos2.y += Math.sin(t * 0.6 + it.phase * 2) * it.glide * 0.4;
            _basis2.compose(_pos2, it.q, _scl2.setScalar(it.scale));
            grp.mesh.setMatrixAt(i, _basis2);
          }
          grp.mesh.instanceMatrix.needsUpdate = true;
        };
        upd(buntingsGrp, rB);
        upd(geese4Grp, rG);
        upd(owlsGrp, rO);
        for (const sc of scatteredCrystals) {
          sc.sp.material.rotation += sc.spin * (dtMs / 1000);
          sc.sp.position.y = sc.baseY + Math.sin(t * 0.7 + sc.bobPhase) * 0.08;
        }
      }
    }

    const magOverlay = $("#introMagnifier");

    function animate() {
      globeFrame = requestAnimationFrame(animate);
      if (globePaused) return;
      const now = performance.now();
      const dtMs = Math.min(now - lastNow, 64);
      lastNow = now;
      const t = now * 0.001;
      timeUniform.value = t;

      currentP += (targetP - currentP) * Math.min(1, 0.085 * (dtMs / 16));
      rig1.zTrans += ((globeDive ? -6.5 : 0.0) - rig1.zTrans) * Math.min(1, (globeDive ? 0.08 : 0.03) * (dtMs / 16));

      const factor = dtMs / 16;
      smooth0.lerp(pointerGL, Math.min(1, 0.032 * factor));
      smooth1.lerp(pointerGL, Math.min(1, 0.025 * factor));

      while (pendingSplats.length) {
        const s = pendingSplats.shift();
        splatMat.uniforms.uTarget.value = velA.texture;
        splatMat.uniforms.uPoint.value.set(s.x, s.y);
        splatMat.uniforms.uForce.value.set(s.fx, s.fy);
        renderPass(splatMat, velB);
        [velA, velB] = [velB, velA];
      }
      divMat.uniforms.uVel.value = velA.texture;
      renderPass(divMat, divRT);
      presMat.uniforms.uDiv.value = divRT.texture;
      for (let i = 0; i < 12; i++) {
        presMat.uniforms.uPres.value = presA.texture;
        renderPass(presMat, presB);
        [presA, presB] = [presB, presA];
      }
      gradSubMat.uniforms.uPres.value = presA.texture;
      gradSubMat.uniforms.uVel.value = velA.texture;
      renderPass(gradSubMat, velB);
      [velA, velB] = [velB, velA];
      advectMat.uniforms.uVel.value = velA.texture;
      advectMat.uniforms.uDt.value = dtMs * 0.001;
      renderPass(advectMat, velB);
      [velA, velB] = [velB, velA];

      const aspect = window.innerWidth / Math.max(1, window.innerHeight);
      uAspect.value = aspect;

      // Map global P (0..1) -> scene progress & transition progress
      const p = currentP;
      const c1 = clamp(p / 0.24, 0, 1) * 0.6;
      const c2 = clamp((p - 0.16) / 0.38, 0, 1) * 0.82;
      const c3 = clamp((p - 0.46) / 0.34, 0, 1) * 1.0;
      const c4 = clamp((p - 0.72) / 0.28, 0, 1) * 0.99;
      const camProgs = [c1, c2, c3, c4];
      rigs.forEach((r, i) => r.update(camProgs[i], t, aspect, smooth0, smooth1));

      const t1 = clamp((p - 0.16) / 0.08, 0, 1);
      const t2 = clamp((p - 0.46) / 0.08, 0, 1);
      const t3 = clamp((p - 0.72) / 0.08, 0, 1);
      const tArr = [t1, t2, t3];

      // Update active dot
      const activeDot = p < 0.20 ? 0 : p < 0.50 ? 1 : p < 0.76 ? 2 : 3;
      dotBtns.forEach((b, idx) => b.classList.toggle("is-on", idx === activeDot));

      // Magnifier SVG visibility during Transition 3 -> 4
      if (magOverlay) {
        const magVis = t3 > 0.01 && t3 < 0.92 ? Math.sin(clamp(t3 / 0.92, 0, 1) * Math.PI) : 0;
        magOverlay.style.opacity = magVis.toFixed(3);
        magOverlay.style.transform = `translate(-50%, -50%) scale(${(0.85 + t3 * 0.65).toFixed(3)})`;
      }

      let activeTrans = -1;
      for (let i = 0; i < 3; i++) {
        if (tArr[i] > 0.001 && tArr[i] < 0.999) { activeTrans = i; break; }
      }

      let vig = vignettes[0];
      if (activeTrans >= 0) {
        const fromIdx = activeTrans, toIdx = activeTrans + 1, tp = tArr[activeTrans];
        animateScene(fromIdx, camProgs[fromIdx], t, dtMs);
        animateScene(toIdx, camProgs[toIdx], t, dtMs);
        globeRenderer.setRenderTarget(rtA);
        globeRenderer.render(scenes[fromIdx], rigs[fromIdx].cam);
        globeRenderer.setRenderTarget(rtB);
        globeRenderer.render(scenes[toIdx], rigs[toIdx].cam);
        const tMat = activeTrans === 0 ? trans1Mat : activeTrans === 1 ? trans2Mat : trans3Mat;
        tMat.uniforms.uProgress.value = tp;
        renderPass(tMat, rtComp);
        finalMat.uniforms.uScene.value = rtComp.texture;
        vig = THREE.MathUtils.lerp(vignettes[fromIdx], vignettes[toIdx], tp);
      } else {
        let curIdx = 0;
        if (t3 >= 0.999) curIdx = 3;
        else if (t2 >= 0.999) curIdx = 2;
        else if (t1 >= 0.999) curIdx = 1;
        animateScene(curIdx, camProgs[curIdx], t, dtMs);
        globeRenderer.setRenderTarget(rtA);
        globeRenderer.render(scenes[curIdx], rigs[curIdx].cam);
        finalMat.uniforms.uScene.value = rtA.texture;
        vig = vignettes[curIdx];
      }

      finalMat.uniforms.uVel.value = velA.texture;
      finalMat.uniforms.uVignette.value = vig;
      renderPass(finalMat, null);
    }
    animate();

    if (window.ResizeObserver) {
      globeResizeObserver = new ResizeObserver(resizeGlobe);
      globeResizeObserver.observe(introEl);
    }
  } catch (error) {
    console.error("Lỗi intro 3D:", error);
  }
}

function resizeGlobe() {
  if (!globeRenderer || !globeThree) return;
  const canvas = $("#earthCanvas");
  const intro = $("#rikaIntro");
  const width = Math.max(1, Math.round(canvas?.clientWidth || intro?.clientWidth || window.innerWidth));
  const height = Math.max(1, Math.round(canvas?.clientHeight || intro?.clientHeight || window.innerHeight));
  if (width < 50 || height < 50) return;
  const dpr = Math.min(window.devicePixelRatio || 1, width < 744 ? 1.75 : 1.5);
  globeRenderer.setPixelRatio(dpr);
  globeRenderer.setSize(width, height, false);
  const w = Math.max(1, Math.floor(width * dpr)), h = Math.max(1, Math.floor(height * dpr));
  if (globeRenderer._rtA) globeRenderer._rtA.setSize(w, h);
  if (globeRenderer._rtB) globeRenderer._rtB.setSize(w, h);
  if (globeRenderer._rtComp) globeRenderer._rtComp.setSize(w, h);
  if (globeRenderer._particleSystems) {
    for (const ps of globeRenderer._particleSystems) {
      ps.material.uniforms.uPixelRatio.value = dpr;
      ps.material.uniforms.uViewportH.value = height;
    }
  }
}

function enterApp() {
  const intro = $("#rikaIntro");
  const app = $("#app");
  if (!intro || !app) return;
  globeDive = true;
  app.classList.remove("hidden");
  intro.classList.add("leaving");
  const delay = REDUCED_MOTION ? 0 : 820;
  setTimeout(() => {
    globePaused = true;
    globeDive = false;
    intro.classList.add("hidden");
    requestAnimationFrame(() => {
      if (composer452) {
        composer452.fitModel();
        composer452.grow();
        composer452.sync();
      }
    });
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
  globePaused = false;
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
      else if (action === "planner3d") openPlanner3D();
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
      ["settingsModal", "exploreModal", "confirmModal", "iruModal", "uploadModal", "modelsModal", "studioModal", "cameraModal", "imageLightboxModal", "planner3dModal"].forEach(closeModal);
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
    initCameraAndImageFeatures();
    initImageGenFeature();
    initPlanner3DUIBindings();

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
    document.getElementById("lockScreen")?.classList.add("hidden");
    document.getElementById("rikaIntro")?.classList.add("hidden");
    document.getElementById("app")?.classList.remove("hidden");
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
  if (composer452 && typeof composer452.fitModel === "function") composer452.fitModel();
  else mv.style.width = "";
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

  const reqImages = (opts && Array.isArray(opts.images)) ? opts.images : [];
  let url, headers, body;
  if (provider.kind === "gemini") {
    url = provider.url + "/" + encodeURIComponent(model.model) + ":streamGenerateContent?alt=sse&key=" + encodeURIComponent(apiKey);
    headers = { "Content-Type": "application/json" };
    body = {
      contents: msgs.map((m, idx) => {
        const parts = [{ text: m.content }];
        if (reqImages.length && idx === msgs.length - 1 && m.role === "user") {
          reqImages.forEach((img) => {
            parts.push({
              inline_data: {
                mime_type: img.mimeType || "image/jpeg",
                data: img.data
              }
            });
          });
        }
        return {
          role: m.role === "assistant" ? "model" : "user",
          parts
        };
      }),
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
    const formattedMsgs = msgs.map((m, idx) => {
      if (reqImages.length && idx === msgs.length - 1 && m.role === "user") {
        return {
          role: "user",
          content: [{ type: "text", text: m.content }].concat(
            reqImages.map((img) => ({
              type: "image_url",
              image_url: { url: img.dataUrl }
            }))
          )
        };
      }
      return m;
    });
    const payload = system
      ? [{ role: "system", content: system }].concat(formattedMsgs)
      : formattedMsgs;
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
      if (reqImages.length && response.status >= 400 && response.status < 500) {
        throw new Error("Mô hình " + model.name + " không hỗ trợ đọc ảnh hoặc từ chối định dạng ảnh (" + String(detail || response.status).slice(0, 120) + "). Hãy chọn mô hình có nhãn Vision (như Gemini 3.5 Flash Lite hoặc Nemotron 3.5 VL).");
      }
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



/* ===================================================================
   CAMERA CAPTURE, IMAGE PASTE/DROP & LIGHTBOX MODULE
   =================================================================== */

let cameraStream = null;
let cameraFacingMode = "environment";
let capturedImageBlob = null;
let capturedImageUrl = "";

function openImageLightbox(src, title) {
  const modal = $("#imageLightboxModal");
  const img = $("#lightboxImg");
  const ttl = $("#lightboxTitle");
  if (!modal || !img || !src) return;
  img.src = src;
  if (ttl) ttl.textContent = title || "Xem ảnh";
  openModal("imageLightboxModal");
}

function stopCameraStream() {
  if (cameraStream) {
    try {
      cameraStream.getTracks().forEach((track) => track.stop());
    } catch {}
    cameraStream = null;
  }
  const video = $("#cameraVideo");
  if (video) video.srcObject = null;
}

function setCameraPreviewMode(hasPreview) {
  const video = $("#cameraVideo");
  const preview = $("#cameraPreview");
  const snapBtn = $("#cameraSnapBtn");
  const switchBtn = $("#cameraSwitchBtn");
  const retakeBtn = $("#cameraRetakeBtn");
  const useBtn = $("#cameraUseBtn");
  if (video) video.classList.toggle("hidden", hasPreview);
  if (preview) preview.classList.toggle("hidden", !hasPreview);
  if (snapBtn) snapBtn.classList.toggle("hidden", hasPreview);
  if (switchBtn) switchBtn.classList.toggle("hidden", hasPreview);
  if (retakeBtn) retakeBtn.classList.toggle("hidden", !hasPreview);
  if (useBtn) useBtn.classList.toggle("hidden", !hasPreview);
}

async function startCameraStream() {
  const video = $("#cameraVideo");
  const errBox = $("#cameraError");
  const errText = $("#cameraErrorText");
  if (!video) return;

  stopCameraStream();
  setCameraPreviewMode(false);
  if (errBox) errBox.classList.add("hidden");

  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    if (errText) errText.textContent = "Trình duyệt không hỗ trợ mở camera trực tiếp. Bạn có thể chọn ảnh từ thiết bị.";
    if (errBox) errBox.classList.remove("hidden");
    return;
  }

  try {
    cameraStream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: cameraFacingMode }, width: { ideal: 1280 }, height: { ideal: 960 } },
      audio: false
    });
    video.srcObject = cameraStream;
    await video.play();
  } catch (err) {
    console.warn("Camera error:", err);
    if (errText) {
      errText.textContent = err && err.name === "NotAllowedError"
        ? "Bạn chưa cấp quyền camera. Hãy cấp quyền hoặc chọn ảnh từ thiết bị."
        : "Không tìm thấy camera khả dụng. Bạn có thể chọn ảnh từ thiết bị.";
    }
    if (errBox) errBox.classList.remove("hidden");
  }
}

function openCameraModal() {
  capturedImageBlob = null;
  if (capturedImageUrl) {
    try { URL.revokeObjectURL(capturedImageUrl); } catch {}
    capturedImageUrl = "";
  }
  openModal("cameraModal");
  startCameraStream();
}

function snapCameraPhoto() {
  const video = $("#cameraVideo");
  const canvas = $("#cameraCanvas");
  const preview = $("#cameraPreview");
  if (!video || !canvas || !preview || !video.videoWidth) {
    showToast("Camera chưa sẵn sàng.");
    return;
  }

  const maxDim = 1280;
  let w = video.videoWidth;
  let h = video.videoHeight;
  if (w > maxDim || h > maxDim) {
    if (w >= h) { h = Math.round((h * maxDim) / w); w = maxDim; }
    else { w = Math.round((w * maxDim) / h); h = maxDim; }
  }

  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  ctx.drawImage(video, 0, 0, w, h);

  canvas.toBlob((blob) => {
    if (!blob) { showToast("Không thể chụp ảnh."); return; }
    capturedImageBlob = blob;
    if (capturedImageUrl) { try { URL.revokeObjectURL(capturedImageUrl); } catch {} }
    capturedImageUrl = URL.createObjectURL(blob);
    preview.src = capturedImageUrl;
    setCameraPreviewMode(true);
  }, "image/jpeg", 0.86);
}

async function useCapturedPhoto() {
  if (!capturedImageBlob) return;
  const fileName = "camera-" + new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19) + ".jpg";
  const file = new File([capturedImageBlob], fileName, { type: "image/jpeg" });
  await addAttachment(file);
  closeModal("cameraModal");
  showToast("Đã thêm ảnh vào tin nhắn.");
  $("#userInput")?.focus();
}

function initCameraAndImageFeatures() {
  $("#cameraBtn")?.addEventListener("click", (e) => {
    e.preventDefault();
    openCameraModal();
  });

  $("#uploadOpenCameraBtn")?.addEventListener("click", (e) => {
    e.preventDefault();
    closeModal("uploadModal");
    openCameraModal();
  });

  $("#cameraSwitchBtn")?.addEventListener("click", () => {
    cameraFacingMode = cameraFacingMode === "environment" ? "user" : "environment";
    startCameraStream();
  });

  $("#cameraSnapBtn")?.addEventListener("click", snapCameraPhoto);

  $("#cameraRetakeBtn")?.addEventListener("click", () => {
    capturedImageBlob = null;
    setCameraPreviewMode(false);
    if (!cameraStream) startCameraStream();
  });

  $("#cameraUseBtn")?.addEventListener("click", useCapturedPhoto);

  const fileInput = $("#cameraFileInput");
  const triggerPick = () => fileInput?.click();
  $("#cameraPickFileBtn")?.addEventListener("click", triggerPick);
  $("#cameraErrorPickBtn")?.addEventListener("click", triggerPick);

  fileInput?.addEventListener("change", async () => {
    const file = fileInput.files && fileInput.files[0];
    if (file) {
      await addAttachment(file);
      closeModal("cameraModal");
      showToast("Đã thêm ảnh vào tin nhắn.");
      $("#userInput")?.focus();
    }
    fileInput.value = "";
  });

  // Paste image directly into composer
  $("#userInput")?.addEventListener("paste", async (e) => {
    const items = e.clipboardData && e.clipboardData.items;
    if (!items) return;
    for (let i = 0; i < items.length; i++) {
      if (items[i].type && items[i].type.startsWith("image/")) {
        const file = items[i].getAsFile();
        if (file) {
          e.preventDefault();
          const named = new File([file], "pasted-" + Date.now() + ".png", { type: file.type || "image/png" });
          await addAttachment(named);
          showToast("Đã dán ảnh.");
        }
      }
    }
  });

  // Drag & drop image onto chatBox
  const chatBox = $("#chatBox");
  if (chatBox) {
    let dragDepth = 0;
    chatBox.addEventListener("dragenter", (e) => {
      if (e.dataTransfer && Array.from(e.dataTransfer.types || []).includes("Files")) {
        e.preventDefault();
        dragDepth++;
        chatBox.classList.add("is-drag-image");
      }
    });
    chatBox.addEventListener("dragover", (e) => {
      if (e.dataTransfer && Array.from(e.dataTransfer.types || []).includes("Files")) {
        e.preventDefault();
        e.dataTransfer.dropEffect = "copy";
      }
    });
    chatBox.addEventListener("dragleave", () => {
      dragDepth = Math.max(0, dragDepth - 1);
      if (!dragDepth) chatBox.classList.remove("is-drag-image");
    });
    chatBox.addEventListener("drop", async (e) => {
      dragDepth = 0;
      chatBox.classList.remove("is-drag-image");
      const files = e.dataTransfer && e.dataTransfer.files;
      if (files && files.length) {
        e.preventDefault();
        for (let i = 0; i < Math.min(files.length, 5); i++) {
          await addAttachment(files[i]);
        }
      }
    });
  }
}

/* ===================================================================
   IMAGE GENERATION (MULTI-PROVIDER) + 2-PASS VERIFICATION
   =================================================================== */

let imageGenMode = false;
let imageGenAspect = "1:1";
let lastPollinationsAt = 0;

const IMAGE_ASPECT_SIZES = {
  "1:1":  { w: 768, h: 768, hordeW: 512, hordeH: 512 },
  "16:9": { w: 1024, h: 576, hordeW: 576, hordeH: 320 },
  "9:16": { w: 576, h: 1024, hordeW: 320, hordeH: 576 },
  "4:3":  { w: 896, h: 672, hordeW: 512, hordeH: 384 }
};

function setImageGenMode(enabled) {
  imageGenMode = !!enabled;
  const btn = $("#imageModeBtn");
  const ratioBar = $("#imageRatioBar");
  const input = $("#userInput");

  if (btn) {
    btn.classList.toggle("is-on", imageGenMode);
    btn.setAttribute("aria-pressed", imageGenMode ? "true" : "false");
  }
  if (ratioBar) {
    ratioBar.classList.toggle("hidden", !imageGenMode);
  }
  if (input) {
    input.placeholder = imageGenMode
      ? "Mô tả bức ảnh bạn muốn Rika vẽ..."
      : "Hỏi Rika bất cứ điều gì...";
  }
}

function shouldHandleAsImageGen(text) {
  const t = String(text || "").trim();
  if (!t) return null;

  const slashMatch = /^(?:\/ve|\/vẽ|\/anh|\/ảnh|\/draw|\/imagine|\/image)\s+(.+)/i.exec(t);
  if (slashMatch) return slashMatch[1].trim();

  if (imageGenMode) return t;

  const intentMatch = /^(?:hãy\s+|làm ơn\s+|giúp\s+(?:mình|tôi)\s+)?(?:tạo|vẽ|sinh|render|generate|draw|create)\s+(?:cho\s+(?:mình|tôi)\\s+)?(?:một\s+|1\s+|bức\s+)?(?:hình\s+ảnh|ảnh|tranh|hình|image|picture|artwork)\b[:\s,]*(.*)/i.exec(t);
  if (intentMatch) {
    return (intentMatch[1] || t).trim() || t;
  }

  return null;
}

function getSparkleSVGDefs() {
  if (document.getElementById("geminiSparkGrad")) return "";
  return `<svg width="0" height="0" style="position:absolute" aria-hidden="true">
    <defs>
      <linearGradient id="geminiSparkGrad" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stop-color="#4285f4"/>
        <stop offset="50%" stop-color="#9b72cb"/>
        <stop offset="100%" stop-color="#d96570"/>
      </linearGradient>
    </defs>
  </svg>`;
}

async function prepareEnglishImagePrompt(rawPrompt) {
  const clean = String(rawPrompt || "").trim();
  const hasNonAscii = /[^\x00-\x7F]/.test(clean);
  if (!hasNonAscii && clean.split(/\s+/).length >= 4) return clean;

  try {
    const controller = new AbortController();
    const tid = setTimeout(() => controller.abort(), 7000);
    const res = await fetch(API_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        messages: [{
          role: "user",
          content: `Translate and expand this image request into a clear, vivid English image generation prompt (under 35 words, output ONLY the English prompt, no quotes): "${clean}"`
        }],
        provider: "openrouter",
        contextNote: "You are an image prompt translator. Output only the English visual description."
      }),
      signal: controller.signal
    });
    clearTimeout(tid);
    if (res.ok) {
      const data = await res.json();
      const translated = (data.choices?.[0]?.message?.content || data.reply || "").trim();
      if (translated && translated.length > 2 && translated.length < 380) {
        return translated.replace(/^["']|["']$/g, "");
      }
    }
  } catch {
    // Fallback prompt gốc nếu mạng chậm
  }
  return clean;
}

function buildPollinationsUrl(prompt, width, height, seed, model) {
  const cleanPrompt = encodeURIComponent(String(prompt || "artistic illustration").trim());
  const m = model || "flux";
  return `https://image.pollinations.ai/prompt/${cleanPrompt}?width=${width}&height=${height}&seed=${seed}&model=${m}&nologo=true`;
}

async function generateViaGeminiKey(prompt, geminiKey) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash-exp-image-generation:generateContent?key=${encodeURIComponent(geminiKey)}`;
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      contents: [{ parts: [{ text: "Generate a high quality image of: " + prompt }] }],
      generationConfig: { responseModalities: ["TEXT", "IMAGE"] }
    })
  });
  if (!res.ok) throw new Error("Gemini API HTTP " + res.status);
  const data = await res.json();
  const parts = data?.candidates?.[0]?.content?.parts || [];
  const imgPart = parts.find((p) => p.inlineData && p.inlineData.data);
  if (!imgPart) throw new Error("Gemini không trả về ảnh.");
  const mime = imgPart.inlineData.mimeType || "image/png";
  return `data:${mime};base64,${imgPart.inlineData.data}`;
}

async function generateViaAIHorde(prompt, width, height, onProgress) {
  const endpoints = [
    "https://stablehorde.net/api/v2",
    "https://aihorde.net/api/v2"
  ];
  let base = endpoints[0];
  let jobId = "";
  let lastErr = null;

  for (const ep of endpoints) {
    try {
      const submitRes = await fetch(`${ep}/generate/async`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "apikey": "0000000000"
        },
        body: JSON.stringify({
          prompt: `${prompt}, high quality, detailed, sharp focus`,
          params: {
            width,
            height,
            steps: 20,
            n: 1,
            sampler_name: "k_euler_a",
            cfg_scale: 7
          },
          nsfw: false,
          censor_nsfw: true,
          r2: false
        })
      });
      if (!submitRes.ok) throw new Error("AI Horde HTTP " + submitRes.status);
      const submitData = await submitRes.json();
      if (!submitData?.id) throw new Error("Không nhận được mã tác vụ.");
      base = ep;
      jobId = submitData.id;
      break;
    } catch (e) {
      lastErr = e;
    }
  }

  if (!jobId) throw lastErr || new Error("Không kết nối được AI Horde.");

  const startAt = Date.now();
  const maxWaitMs = 90000;

  while (Date.now() - startAt < maxWaitMs) {
    await new Promise((r) => setTimeout(r, 2200));
    let st = null;
    try {
      const statusRes = await fetch(`${base}/generate/status/${encodeURIComponent(jobId)}`, {
        headers: { "apikey": "0000000000" }
      });
      if (!statusRes.ok) continue;
      st = await statusRes.json();
    } catch {
      continue;
    }

    if (st.faulted) throw new Error("Máy chủ tạo ảnh gặp sự cố.");

    if (st.done && Array.isArray(st.generations) && st.generations.length) {
      const gen = st.generations[0];
      if (gen.censored) throw new Error("Nội dung ảnh bị bộ lọc an toàn từ chối.");
      const imgVal = gen.img || "";
      if (!imgVal) throw new Error("Ảnh trả về bị trống.");
      if (imgVal.startsWith("http://") || imgVal.startsWith("https://") || imgVal.startsWith("data:")) {
        return imgVal;
      }
      return "data:image/webp;base64," + imgVal;
    }

    const waitSec = Number(st.wait_time) || 0;
    const qPos = Number(st.queue_position) || 0;
    const elapsed = (Date.now() - startAt) / 1000;
    const pct = Math.min(48, 25 + Math.round(elapsed * 0.8));
    if (st.processing > 0) {
      onProgress("gen", pct, "AI đang vẽ từng chi tiết hình ảnh...");
    } else if (qPos > 0) {
      onProgress("gen", pct, `Đang xếp hàng (#${qPos}${waitSec ? ` · ~${waitSec}s` : ""})...`);
    } else {
      onProgress("gen", pct, "Đang xử lý hình ảnh...");
    }
  }

  throw new Error("Quá thời gian chờ máy chủ tạo ảnh.");
}

async function generateViaHercai(prompt) {
  const res = await fetch(`https://hercai.onrender.com/v3/text2image?prompt=${encodeURIComponent(prompt)}`);
  if (!res.ok) throw new Error("Hercai HTTP " + res.status);
  const data = await res.json();
  if (!data || !data.url) throw new Error("Hercai không trả về URL ảnh.");
  return data.url;
}

function inspectCanvasForRateLimitBanner(img) {
  try {
    const w = img.naturalWidth;
    const h = img.naturalHeight;
    if (!w || !h) return null;
    const canvas = document.createElement("canvas");
    canvas.width = Math.min(w, 256);
    canvas.height = Math.min(h, 256);
    const ctx = canvas.getContext("2d");
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

    // Kiểm tra dải đáy ảnh (nơi Pollinations vẽ nền kem phẳng "Free limit reached")
    const cw = canvas.width;
    const ch = canvas.height;
    const yStart = Math.floor(ch * 0.84);
    const yEnd = Math.floor(ch * 0.94);
    const xStart = Math.floor(cw * 0.12);
    const xEnd = Math.floor(cw * 0.88);
    const data = ctx.getImageData(xStart, yStart, xEnd - xStart, yEnd - yStart).data;

    let creamCount = 0;
    let total = 0;
    for (let i = 0; i < data.length; i += 4) {
      const r = data[i], g = data[i + 1], b = data[i + 2];
      total++;
      // Màu nền kem của banner "Free limit reached" (~248, 242, 220)
      if (r >= 238 && g >= 230 && b >= 200 && (r - b) >= 8 && (r - b) <= 45) {
        creamCount++;
      }
    }
    const isBanner = total > 0 && (creamCount / total) > 0.88;
    return { isBanner, canvas };
  } catch {
    return null; // CORS tainted canvas
  }
}

function loadImageWithCheck(url, timeoutMs = 40000, useCors = true) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    if (useCors && !url.startsWith("data:") && !url.startsWith("blob:")) {
      img.crossOrigin = "anonymous";
    }
    let done = false;
    const timer = setTimeout(() => {
      if (done) return;
      done = true;
      img.src = "";
      reject(new Error("Quá thời gian tải ảnh."));
    }, timeoutMs);

    img.onload = async () => {
      if (done) return;
      try {
        if (typeof img.decode === "function") {
          await img.decode();
        }
      } catch {
        // Fallback kiểm tra naturalWidth
      }
      if (done) return;
      clearTimeout(timer);
      done = true;
      if (!img.complete || img.naturalWidth < 64 || img.naturalHeight < 64) {
        reject(new Error("Ảnh bị lỗi kích thước hoặc hỏng dữ liệu."));
        return;
      }

      const check = inspectCanvasForRateLimitBanner(img);
      if (check && check.isBanner) {
        reject(new Error("Máy chủ miễn phí đang giới hạn 45 giây/ảnh (Free limit reached)."));
        return;
      }

      let exportedBlobUrl = "";
      if (useCors) {
        try {
          const c = document.createElement("canvas");
          c.width = img.naturalWidth;
          c.height = img.naturalHeight;
          c.getContext("2d").drawImage(img, 0, 0);
          const blob = await new Promise((res) => c.toBlob(res, "image/jpeg", 0.92));
          if (blob && blob.size > 1024) {
            exportedBlobUrl = URL.createObjectURL(blob);
          }
        } catch {
          exportedBlobUrl = "";
        }
      }

      resolve({
        width: img.naturalWidth,
        height: img.naturalHeight,
        blobUrl: exportedBlobUrl
      });
    };

    img.onerror = () => {
      if (done) return;
      clearTimeout(timer);
      done = true;
      if (useCors && !url.startsWith("data:") && !url.startsWith("blob:")) {
        // Thử lại không dùng crossOrigin nếu host không trả CORS header
        loadImageWithCheck(url, timeoutMs, false).then(resolve, reject);
        return;
      }
      reject(new Error("Không thể tải hình ảnh."));
    };

    img.src = url;
  });
}

function dataUrlToBlob(dataUrl) {
  const parts = String(dataUrl).split(",");
  const mimeMatch = /data:([^;]+);base64/i.exec(parts[0] || "");
  const mime = mimeMatch ? mimeMatch[1] : "image/webp";
  const bin = atob(parts[1] || "");
  const len = bin.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: mime });
}

// Kiểm tra ảnh 2 lần: Lần 1 tải & kiểm tra banner/lỗi -> Lần 2 giải mã/tải lại từ Blob hoặc URL gốc (không tạo request mới gây 45s limit)
async function verifyImageTwice(imageSource, onStage) {
  const isDataUrl = imageSource.startsWith("data:");

  onStage("pass1", 62, "Đang tải & kiểm tra lỗi ảnh (Lần 1/2)...");
  const pass1 = await loadImageWithCheck(imageSource, 40000, true);

  await new Promise((r) => setTimeout(r, 350));

  onStage("pass2", 86, "Đang tải lại & xác minh ảnh (Lần 2/2)...");

  if (isDataUrl) {
    const blob = dataUrlToBlob(imageSource);
    if (!blob || blob.size < 1024) throw new Error("Dữ liệu ảnh bị hỏng.");
    const objUrl = URL.createObjectURL(blob);
    const pass2 = await loadImageWithCheck(objUrl, 20000, false);
    if (pass2.width !== pass1.width || pass2.height !== pass1.height) {
      URL.revokeObjectURL(objUrl);
      throw new Error("Kích thước ảnh không khớp giữa 2 lần kiểm tra.");
    }
    return {
      displayUrl: objUrl,
      persistUrl: imageSource,
      width: pass1.width,
      height: pass1.height
    };
  }

  // Nếu lần 1 đã xuất được Blob sạch từ Canvas -> tải lại & decode lần 2 từ Blob (vừa kiểm tra lỗi, vừa không tốn thêm lượt 45s của Pollinations!)
  if (pass1.blobUrl) {
    const pass2 = await loadImageWithCheck(pass1.blobUrl, 20000, false);
    if (pass2.width !== pass1.width || pass2.height !== pass1.height) {
      URL.revokeObjectURL(pass1.blobUrl);
      throw new Error("Kích thước ảnh không khớp giữa 2 lần kiểm tra.");
    }
    return {
      displayUrl: pass1.blobUrl,
      persistUrl: imageSource,
      width: pass1.width,
      height: pass1.height
    };
  }

  // Fallback tải lại trực tiếp bằng URL gốc (giữ nguyên URL để không phá chữ ký hoặc cache)
  const pass2Img = await loadImageWithCheck(imageSource, 35000, false);
  if (pass2Img.width !== pass1.width || pass2Img.height !== pass1.height) {
    throw new Error("Kích thước ảnh không khớp giữa 2 lần tải.");
  }

  return {
    displayUrl: imageSource,
    persistUrl: imageSource,
    width: pass1.width,
    height: pass1.height
  };
}

function renderCompletedGeneratedImage(genData) {
  const card = document.createElement("div");
  card.className = "gemini-img-card is-done";

  const frame = document.createElement("div");
  frame.className = "gemini-img-frame";
  const aspectCss = String(genData.aspect || "1:1").replace(":", " / ");
  frame.style.aspectRatio = aspectCss;

  const img = document.createElement("img");
  img.src = genData.displayUrl || genData.url;
  img.alt = genData.prompt || "Ảnh AI tạo";
  img.loading = "lazy";
  frame.addEventListener("click", () => openImageLightbox(img.src, genData.prompt || "Ảnh AI tạo"));

  img.onerror = () => {
    frame.innerHTML = `<div class="gemini-stage-center" style="padding:24px;"><span class="gemini-stage-badge">⚠️ Không thể hiển thị ảnh</span><span class="gemini-stage-sub">Bấm Tạo lại để vẽ ảnh mới.</span></div>`;
  };
  frame.appendChild(img);

  const footer = document.createElement("div");
  footer.className = "gemini-img-footer";

  const badge = document.createElement("span");
  badge.className = "gemini-verified-badge";
  badge.textContent = "✓ Đã kiểm tra 2/2 lần · Không lỗi";

  const actions = document.createElement("div");
  actions.className = "gemini-img-actions";

  const dlBtn = document.createElement("button");
  dlBtn.type = "button";
  dlBtn.className = "gemini-img-btn";
  dlBtn.textContent = "⬇ Tải ảnh";
  dlBtn.addEventListener("click", () => downloadGeneratedImage(img.src, genData.prompt));

  const regenBtn = document.createElement("button");
  regenBtn.type = "button";
  regenBtn.className = "gemini-img-btn";
  regenBtn.textContent = "🔄 Tạo lại";
  regenBtn.addEventListener("click", () => {
    if (isSending) return;
    generateImageFlow(genData.prompt, genData.aspect || "1:1");
  });

  actions.append(dlBtn, regenBtn);
  footer.append(badge, actions);
  card.append(frame, footer);
  return card;
}

async function downloadGeneratedImage(url, prompt) {
  try {
    const res = await fetch(url);
    const blob = await res.blob();
    const a = document.createElement("a");
    const obj = URL.createObjectURL(blob);
    a.href = obj;
    a.download = "rika-ai-" + Date.now() + ".png";
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(obj); a.remove(); }, 1000);
    showToast("Đang tải ảnh xuống...");
  } catch {
    window.open(url, "_blank", "noopener");
  }
}

function createImageProgressMessage(prompt, aspect) {
  const box = $("#messages");
  if (!box) return null;

  const wrapper = document.createElement("article");
  wrapper.className = "message assistant is-new";
  wrapper.id = "imgGenProgressMsg";

  const avatar = document.createElement("div");
  avatar.className = "message-avatar";
  avatar.textContent = "R";

  const content = document.createElement("div");
  content.className = "message-content";

  const name = document.createElement("div");
  name.className = "message-name";
  name.textContent = "Rika · Tạo ảnh";

  const card = document.createElement("div");
  card.className = "gemini-img-card is-loading";
  card.innerHTML = `
    ${getSparkleSVGDefs()}
    <div class="gemini-img-header">
      <span class="gemini-sparkle" aria-hidden="true">
        <svg viewBox="0 0 24 24"><path d="M12 1.6c.8 5.3 5.1 9.6 10.4 10.4-5.3.8-9.6 5.1-10.4 10.4C11.2 17.1 6.9 12.8 1.6 12 6.9 11.2 11.2 6.9 12 1.6Z"/></svg>
      </span>
      <span class="gemini-img-status">Đang phân tích mô tả...</span>
      <span class="gemini-img-percent">10%</span>
    </div>
    <div class="gemini-progress-track">
      <div class="gemini-progress-fill" style="width: 10%;"></div>
    </div>
    <div class="gemini-steps">
      <div class="gemini-step is-active" data-step="prep"><span class="gemini-step-dot">1</span><span>Phân tích mô tả</span></div>
      <div class="gemini-step" data-step="gen"><span class="gemini-step-dot">2</span><span>Đang vẽ hình ảnh</span></div>
      <div class="gemini-step" data-step="pass1"><span class="gemini-step-dot">3</span><span>Kiểm tra lỗi (Lần 1/2)</span></div>
      <div class="gemini-step" data-step="pass2"><span class="gemini-step-dot">4</span><span>Xác minh lại (Lần 2/2)</span></div>
    </div>
    <div class="gemini-stage" style="aspect-ratio: ${aspect.replace(":", " / ")};">
      <div class="gemini-stage-center">
        <span class="gemini-stage-badge">✨ Đang khởi tạo...</span>
        <span class="gemini-stage-sub">${escapeHTML(makeTitle(prompt))}</span>
      </div>
    </div>
  `;

  content.append(name, card);
  wrapper.append(avatar, content);
  box.appendChild(wrapper);
  scrollToBottom();

  const statusEl = card.querySelector(".gemini-img-status");
  const percentEl = card.querySelector(".gemini-img-percent");
  const fillEl = card.querySelector(".gemini-progress-fill");
  const stageBadge = card.querySelector(".gemini-stage-badge");
  const stepOrder = ["prep", "gen", "pass1", "pass2"];

  return {
    el: wrapper,
    setProgress(activeStep, pct, text) {
      if (!wrapper.isConnected) return;
      if (statusEl) statusEl.textContent = text;
      if (stageBadge) stageBadge.textContent = "✨ " + text;
      if (percentEl) percentEl.textContent = Math.round(pct) + "%";
      if (fillEl) fillEl.style.width = Math.round(pct) + "%";

      const activeIdx = stepOrder.indexOf(activeStep);
      stepOrder.forEach((s, idx) => {
        const node = card.querySelector(`.gemini-step[data-step="${s}"]`);
        if (!node) return;
        const dot = node.querySelector(".gemini-step-dot");
        node.classList.remove("is-active", "is-done", "is-error");
        if (idx < activeIdx || activeStep === "done") {
          node.classList.add("is-done");
          if (dot) dot.textContent = "✓";
        } else if (idx === activeIdx) {
          node.classList.add("is-active");
          if (dot) dot.textContent = String(idx + 1);
        } else {
          if (dot) dot.textContent = String(idx + 1);
        }
      });
    },
    setError(errText) {
      if (!wrapper.isConnected) return;
      card.classList.remove("is-loading");
      card.classList.add("is-error");
      if (statusEl) statusEl.textContent = "Tạo ảnh thất bại";
      if (percentEl) percentEl.textContent = "Lỗi";
      if (stageBadge) stageBadge.textContent = "⚠️ " + errText;
      const active = card.querySelector(".gemini-step.is-active");
      if (active) {
        active.classList.remove("is-active");
        active.classList.add("is-error");
        const dot = active.querySelector(".gemini-step-dot");
        if (dot) dot.textContent = "!";
      }
    }
  };
}

async function generateImageFlow(prompt, overrideAspect) {
  const cleanPrompt = String(prompt || "").trim();
  if (!cleanPrompt || isSending) return;

  const aspect = overrideAspect || imageGenAspect || "1:1";
  const dims = IMAGE_ASPECT_SIZES[aspect] || IMAGE_ASPECT_SIZES["1:1"];

  let chat = getCurrentChat();
  if (!chat) { createChat(); chat = getCurrentChat(); }
  if (!chat) return;

  chat.messages.push({
    role: "user",
    content: "🎨 Tạo ảnh: " + cleanPrompt,
    attachments: []
  });
  if (chat.messages.filter((m) => m.role === "user").length === 1) {
    chat.title = makeTitle("Tạo ảnh: " + cleanPrompt);
  }
  chat.updatedAt = Date.now();
  saveChats();
  renderHistory();
  renderMessages();
  updateChatTitle();

  const input = $("#userInput");
  if (input) { input.value = ""; input.style.height = "auto"; }
  syncComposerReady();

  isSending = true;
  syncComposerGen(true);

  const progressUI = createImageProgressMessage(cleanPrompt, aspect);
  const chatIdSnapshot = chat.id;
  const setProg = (step, pct, msg) => progressUI?.setProgress(step, pct, msg);

  try {
    setProg("prep", 12, "Đang phân tích & tối ưu mô tả...");
    const enPrompt = await prepareEnglishImagePrompt(cleanPrompt);

    let verifiedResult = null;
    const errors = [];

    // 1. Thử Gemini Key nếu người dùng đã nhập
    const geminiKey = typeof plusGetKeys === "function" ? plusGetKeys().gemini : "";
    if (geminiKey && !verifiedResult) {
      try {
        setProg("gen", 28, "Đang vẽ ảnh bằng Gemini...");
        const src = await generateViaGeminiKey(enPrompt, geminiKey);
        verifiedResult = await verifyImageTwice(src, setProg);
      } catch (e) {
        errors.push("Gemini: " + (e?.message || "lỗi"));
      }
    }

    // 2. Thử Pollinations (nếu chưa qua 46s từ lần trước thì ưu tiên AI Horde/Hercai trước)
    const sinceLastPolli = Date.now() - lastPollinationsAt;
    if (!verifiedResult && sinceLastPolli >= 46000) {
      try {
        setProg("gen", 32, "Đang vẽ hình ảnh theo mô tả...");
        const seed = Math.floor(Math.random() * 1000000);
        const url = buildPollinationsUrl(enPrompt, dims.w, dims.h, seed, "flux");
        lastPollinationsAt = Date.now();
        verifiedResult = await verifyImageTwice(url, setProg);
      } catch (e) {
        errors.push("Pollinations: " + (e?.message || "lỗi"));
      }
    }

    // 3. Dự phòng AI Horde
    if (!verifiedResult) {
      try {
        setProg("gen", 30, "Đang vẽ bằng máy chủ dự phòng (AI Horde)...");
        const src = await generateViaAIHorde(enPrompt, dims.hordeW, dims.hordeH, setProg);
        verifiedResult = await verifyImageTwice(src, setProg);
      } catch (e) {
        errors.push("AI Horde: " + (e?.message || "lỗi"));
      }
    }

    // 4. Dự phòng Hercai
    if (!verifiedResult) {
      try {
        setProg("gen", 42, "Đang thử máy chủ dự phòng Hercai...");
        const url = await generateViaHercai(enPrompt);
        verifiedResult = await verifyImageTwice(url, setProg);
      } catch (e) {
        errors.push("Hercai: " + (e?.message || "lỗi"));
      }
    }

    // 5. Nếu tất cả đều bận và Pollinations đang trong thời gian chờ 45s -> đếm ngược chờ rồi vẽ bằng Pollinations
    if (!verifiedResult) {
      const remainMs = Math.max(0, 46000 - (Date.now() - lastPollinationsAt));
      if (remainMs > 0 && remainMs <= 46000) {
        let secs = Math.ceil(remainMs / 1000);
        while (secs > 0) {
          setProg("gen", 24, `Đang chờ máy chủ sẵn sàng (${secs}s)...`);
          await new Promise((r) => setTimeout(r, 1000));
          secs--;
        }
        setProg("gen", 36, "Đang vẽ lại hình ảnh...");
        const seed = Math.floor(Math.random() * 1000000);
        const url = buildPollinationsUrl(enPrompt, dims.w, dims.h, seed, "flux");
        lastPollinationsAt = Date.now();
        verifiedResult = await verifyImageTwice(url, setProg);
      }
    }

    if (!verifiedResult) {
      throw new Error("Không thể tạo ảnh lúc này (" + errors.join(" | ") + ")");
    }

    setProg("done", 100, "Hoàn tất · Đã kiểm tra ảnh 2/2 lần");
    await new Promise((r) => setTimeout(r, 350));

    const targetChat = chats.find((c) => c.id === chatIdSnapshot);
    if (targetChat) {
      targetChat.messages.push({
        role: "assistant",
        content: `Đã tạo xong ảnh theo yêu cầu (**${aspect}** · ${verifiedResult.width}×${verifiedResult.height}): _"${cleanPrompt}"_`,
        modelName: "Rika Imagen",
        generatedImage: {
          url: verifiedResult.persistUrl,
          displayUrl: verifiedResult.displayUrl,
          prompt: cleanPrompt,
          aspect,
          width: verifiedResult.width,
          height: verifiedResult.height,
          verified: true
        }
      });
      targetChat.updatedAt = Date.now();
      saveChats();
    }
  } catch (err) {
    progressUI?.setError(err?.message || "Không thể tạo hoặc xác minh ảnh.");
    await new Promise((r) => setTimeout(r, 900));
    const targetChat = chats.find((c) => c.id === chatIdSnapshot);
    if (targetChat) {
      targetChat.messages.push({
        role: "assistant",
        content: "Rika chưa thể hoàn tất tạo ảnh sau khi kiểm tra.\n\n**Lỗi:** " + (err?.message || "Lỗi kết nối máy chủ tạo ảnh."),
        modelName: "Rika Imagen"
      });
      targetChat.updatedAt = Date.now();
      saveChats();
    }
  } finally {
    isSending = false;
    syncComposerGen(false);
    $("#imgGenProgressMsg")?.remove();
    renderHistory();
    renderMessages();
    updateChatTitle();
  }
}

function initImageGenFeature() {
  const modeBtn = $("#imageModeBtn");
  modeBtn?.addEventListener("click", () => {
    setImageGenMode(!imageGenMode);
    if (imageGenMode) {
      showToast("Đã bật chế độ tạo ảnh AI.");
      $("#userInput")?.focus();
    }
  });

  $$("#imageRatioBar .ratio-chip").forEach((chip) => {
    chip.addEventListener("click", () => {
      imageGenAspect = chip.dataset.ratio || "1:1";
      $$("#imageRatioBar .ratio-chip").forEach((c) => c.classList.toggle("is-on", c === chip));
    });
  });
}


/* ===================================================================
   PLANNER 3D MODULE — Tự thiết kế 3D kiểu Planner 5D
   =================================================================== */

const P3D_STORAGE_KEY = "rika_planner3d_v1";

const P3D_CATALOG = {
  shapes: [
    { type: "box",      name: "Khối hộp",     ico: "⬜", color: "#10a37f", mat: "matte" },
    { type: "cylinder", name: "Hình trụ",     ico: "🛢️", color: "#3b82f6", mat: "matte" },
    { type: "sphere",   name: "Hình cầu",     ico: "⚪", color: "#f59e0b", mat: "gloss" },
    { type: "cone",     name: "Hình nón",     ico: "🔺", color: "#ef4444", mat: "matte" },
    { type: "pyramid",  name: "Kim tự tháp",  ico: "📐", color: "#eab308", mat: "matte" },
    { type: "arch",     name: "Cổng vòm",     ico: "🏛️", color: "#e2e8f0", mat: "matte" }
  ],
  arch: [
    { type: "wall",     name: "Tường",        ico: "🧱", color: "#e5e7eb", mat: "matte" },
    { type: "door",     name: "Cửa đi",       ico: "🚪", color: "#8d5524", mat: "matte" },
    { type: "window",   name: "Cửa sổ",       ico: "🪟", color: "#93c5fd", mat: "glass" },
    { type: "floor",    name: "Tấm sàn",      ico: "🟫", color: "#d4a373", mat: "matte" },
    { type: "stairs",   name: "Cầu thang",    ico: "🪜", color: "#cbd5e1", mat: "matte" },
    { type: "pillar",   name: "Cột trụ",      ico: "🏛", color: "#f1f5f9", mat: "matte" }
  ],
  furniture: [
    { type: "sofa",     name: "Ghế Sofa",     ico: "🛋️", color: "#3b82f6", mat: "matte" },
    { type: "table",    name: "Bàn trà",      ico: "🪵", color: "#b07d4f", mat: "matte" },
    { type: "desk",     name: "Bàn làm việc", ico: "🖥️", color: "#d4a373", mat: "matte" },
    { type: "chair",    name: "Ghế ngồi",     ico: "🪑", color: "#64748b", mat: "matte" },
    { type: "bed",      name: "Giường ngủ",   ico: "🛏️", color: "#f8fafc", mat: "matte" },
    { type: "wardrobe", name: "Tủ quần áo",   ico: "🗄️", color: "#8d5524", mat: "matte" },
    { type: "tvstand",  name: "Kệ TV",        ico: "📺", color: "#334155", mat: "gloss" }
  ],
  decor: [
    { type: "lamp",     name: "Đèn đứng",     ico: "💡", color: "#fde047", mat: "neon"  },
    { type: "plant",    name: "Cây xanh",     ico: "🪴", color: "#22c55e", mat: "matte" },
    { type: "rug",      name: "Thảm trải",    ico: "🧶", color: "#f43f5e", mat: "matte" },
    { type: "kitchen",  name: "Quầy bếp",     ico: "🍳", color: "#e2e8f0", mat: "gloss" },
    { type: "fence",    name: "Hàng rào",     ico: "🚧", color: "#b07d4f", mat: "matte" }
  ]
};

let p3d = null;
let p3dActiveCat = "shapes";
let p3dBindingsDone = false;

function p3dFindCatalogItem(type) {
  for (const cat of Object.keys(P3D_CATALOG)) {
    const found = P3D_CATALOG[cat].find((it) => it.type === type);
    if (found) return found;
  }
  return { type, name: "Khối 3D", ico: "🧊", color: "#10a37f", mat: "matte" };
}

function p3dCreateMaterial(THREE, colorHex, matType) {
  const col = new THREE.Color(colorHex || "#10a37f");
  if (matType === "gloss") {
    return new THREE.MeshStandardMaterial({ color: col, roughness: 0.16, metalness: 0.08 });
  }
  if (matType === "metal") {
    return new THREE.MeshStandardMaterial({ color: col, roughness: 0.28, metalness: 0.85 });
  }
  if (matType === "glass") {
    return new THREE.MeshPhysicalMaterial({
      color: col,
      roughness: 0.08,
      metalness: 0.05,
      transparent: true,
      opacity: 0.45
    });
  }
  if (matType === "neon") {
    return new THREE.MeshStandardMaterial({
      color: col,
      emissive: col,
      emissiveIntensity: 0.75,
      roughness: 0.3
    });
  }
  return new THREE.MeshStandardMaterial({ color: col, roughness: 0.78, metalness: 0.04 });
}

function p3dApplyMaterialProps(group, colorHex, matType) {
  if (!p3d || !group) return;
  const THREE = p3d.THREE;
  group.userData.color = colorHex;
  group.userData.matType = matType;
  const mainMat = p3dCreateMaterial(THREE, colorHex, matType);

  group.traverse((child) => {
    if (!child.isMesh) return;
    if (child.userData.fixedMat) return;
    if (child.material && child.material.dispose) child.material.dispose();
    child.material = mainMat;
  });
}

function p3dBuildMesh(THREE, type, colorHex, matType) {
  const group = new THREE.Group();
  const mainMat = p3dCreateMaterial(THREE, colorHex, matType);

  const addPart = (geo, x, y, z, mat = mainMat, fixedMat = false) => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    m.castShadow = true;
    m.receiveShadow = true;
    if (fixedMat) m.userData.fixedMat = true;
    group.add(m);
    return m;
  };

  switch (type) {
    case "box":
      addPart(new THREE.BoxGeometry(1, 1, 1), 0, 0.5, 0);
      break;
    case "cylinder":
      addPart(new THREE.CylinderGeometry(0.5, 0.5, 1, 28), 0, 0.5, 0);
      break;
    case "sphere":
      addPart(new THREE.SphereGeometry(0.5, 28, 20), 0, 0.5, 0);
      break;
    case "cone":
      addPart(new THREE.ConeGeometry(0.55, 1.1, 28), 0, 0.55, 0);
      break;
    case "pyramid":
      addPart(new THREE.ConeGeometry(0.65, 1, 4), 0, 0.5, 0);
      break;
    case "arch": {
      addPart(new THREE.BoxGeometry(0.35, 1.8, 0.4), -0.65, 0.9, 0);
      addPart(new THREE.BoxGeometry(0.35, 1.8, 0.4), 0.65, 0.9, 0);
      addPart(new THREE.BoxGeometry(1.65, 0.35, 0.4), 0, 1.95, 0);
      break;
    }
    case "wall":
      addPart(new THREE.BoxGeometry(3, 2.6, 0.2), 0, 1.3, 0);
      break;
    case "floor":
      addPart(new THREE.BoxGeometry(3, 0.08, 3), 0, 0.04, 0);
      break;
    case "pillar":
      addPart(new THREE.BoxGeometry(0.45, 0.14, 0.45), 0, 0.07, 0);
      addPart(new THREE.CylinderGeometry(0.16, 0.18, 2.4, 20), 0, 1.3, 0);
      addPart(new THREE.BoxGeometry(0.45, 0.14, 0.45), 0, 2.55, 0);
      break;
    case "door": {
      const frameMat = new THREE.MeshStandardMaterial({ color: 0x475569, roughness: 0.6 });
      const knobMat = new THREE.MeshStandardMaterial({ color: 0xfbbf24, metalness: 0.85, roughness: 0.2 });
      addPart(new THREE.BoxGeometry(0.1, 2.1, 0.16), -0.5, 1.05, 0, frameMat, true);
      addPart(new THREE.BoxGeometry(0.1, 2.1, 0.16), 0.5, 1.05, 0, frameMat, true);
      addPart(new THREE.BoxGeometry(1.1, 0.1, 0.16), 0, 2.15, 0, frameMat, true);
      addPart(new THREE.BoxGeometry(0.9, 2.05, 0.07), 0, 1.025, 0);
      addPart(new THREE.SphereGeometry(0.04, 12, 12), 0.34, 1.0, 0.06, knobMat, true);
      break;
    }
    case "window": {
      const frameMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.45 });
      addPart(new THREE.BoxGeometry(1.4, 0.08, 0.14), 0, 0.04, 0, frameMat, true);
      addPart(new THREE.BoxGeometry(1.4, 0.08, 0.14), 0, 1.24, 0, frameMat, true);
      addPart(new THREE.BoxGeometry(0.08, 1.28, 0.14), -0.66, 0.64, 0, frameMat, true);
      addPart(new THREE.BoxGeometry(0.08, 1.28, 0.14), 0.66, 0.64, 0, frameMat, true);
      addPart(new THREE.BoxGeometry(0.05, 1.2, 0.12), 0, 0.64, 0, frameMat, true);
      addPart(new THREE.BoxGeometry(1.24, 1.12, 0.04), 0, 0.64, 0);
      break;
    }
    case "stairs": {
      for (let i = 0; i < 6; i++) {
        const h = (i + 1) * 0.25;
        addPart(new THREE.BoxGeometry(1.2, h, 0.35), 0, h / 2, -0.875 + i * 0.35);
      }
      break;
    }
    case "sofa": {
      const legMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.5 });
      addPart(new THREE.BoxGeometry(2.1, 0.32, 0.9), 0, 0.24, 0);
      addPart(new THREE.BoxGeometry(2.1, 0.55, 0.22), 0, 0.65, -0.34);
      addPart(new THREE.BoxGeometry(0.2, 0.45, 0.9), -0.95, 0.46, 0);
      addPart(new THREE.BoxGeometry(0.2, 0.45, 0.9), 0.95, 0.46, 0);
      [[-0.92, -0.35], [0.92, -0.35], [-0.92, 0.35], [0.92, 0.35]].forEach(([lx, lz]) => {
        addPart(new THREE.CylinderGeometry(0.03, 0.025, 0.1, 10), lx, 0.05, lz, legMat, true);
      });
      break;
    }
    case "table": {
      addPart(new THREE.BoxGeometry(1.3, 0.07, 0.75), 0, 0.45, 0);
      [[-0.55, -0.3], [0.55, -0.3], [-0.55, 0.3], [0.55, 0.3]].forEach(([lx, lz]) => {
        addPart(new THREE.CylinderGeometry(0.03, 0.025, 0.42, 12), lx, 0.21, lz);
      });
      break;
    }
    case "desk": {
      const metalMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, metalness: 0.7, roughness: 0.35 });
      addPart(new THREE.BoxGeometry(1.6, 0.06, 0.8), 0, 0.75, 0);
      [[-0.72, -0.34], [0.72, -0.34], [-0.72, 0.34], [0.72, 0.34]].forEach(([lx, lz]) => {
        addPart(new THREE.BoxGeometry(0.05, 0.72, 0.05), lx, 0.36, lz, metalMat, true);
      });
      break;
    }
    case "chair": {
      addPart(new THREE.BoxGeometry(0.5, 0.06, 0.5), 0, 0.45, 0);
      addPart(new THREE.BoxGeometry(0.5, 0.52, 0.06), 0, 0.72, -0.22);
      [[-0.2, -0.2], [0.2, -0.2], [-0.2, 0.2], [0.2, 0.2]].forEach(([lx, lz]) => {
        addPart(new THREE.CylinderGeometry(0.025, 0.02, 0.42, 10), lx, 0.21, lz);
      });
      break;
    }
    case "bed": {
      const frameMat = new THREE.MeshStandardMaterial({ color: 0x8d5524, roughness: 0.7 });
      const pillowMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.85 });
      addPart(new THREE.BoxGeometry(1.8, 0.22, 2.2), 0, 0.16, 0, frameMat, true);
      addPart(new THREE.BoxGeometry(1.8, 0.85, 0.12), 0, 0.45, -1.04, frameMat, true);
      addPart(new THREE.BoxGeometry(1.68, 0.22, 2.04), 0, 0.38, 0.02);
      addPart(new THREE.BoxGeometry(0.62, 0.12, 0.38), -0.42, 0.54, -0.72, pillowMat, true);
      addPart(new THREE.BoxGeometry(0.62, 0.12, 0.38), 0.42, 0.54, -0.72, pillowMat, true);
      break;
    }
    case "wardrobe": {
      const handleMat = new THREE.MeshStandardMaterial({ color: 0xcbd5e1, metalness: 0.8, roughness: 0.25 });
      addPart(new THREE.BoxGeometry(1.4, 2.1, 0.6), 0, 1.05, 0);
      addPart(new THREE.BoxGeometry(0.03, 0.25, 0.03), -0.08, 1.1, 0.31, handleMat, true);
      addPart(new THREE.BoxGeometry(0.03, 0.25, 0.03), 0.08, 1.1, 0.31, handleMat, true);
      break;
    }
    case "tvstand": {
      const screenMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.15, metalness: 0.3 });
      addPart(new THREE.BoxGeometry(1.8, 0.42, 0.45), 0, 0.21, 0);
      addPart(new THREE.BoxGeometry(1.3, 0.76, 0.05), 0, 0.92, -0.05, screenMat, true);
      addPart(new THREE.BoxGeometry(0.22, 0.14, 0.12), 0, 0.48, -0.05, screenMat, true);
      break;
    }
    case "lamp": {
      const poleMat = new THREE.MeshStandardMaterial({ color: 0x334155, metalness: 0.8, roughness: 0.3 });
      addPart(new THREE.CylinderGeometry(0.2, 0.22, 0.05, 20), 0, 0.025, 0, poleMat, true);
      addPart(new THREE.CylinderGeometry(0.025, 0.025, 1.5, 12), 0, 0.77, 0, poleMat, true);
      addPart(new THREE.CylinderGeometry(0.16, 0.28, 0.34, 20), 0, 1.58, 0);
      break;
    }
    case "plant": {
      const potMat = new THREE.MeshStandardMaterial({ color: 0xb45309, roughness: 0.8 });
      addPart(new THREE.CylinderGeometry(0.22, 0.15, 0.35, 16), 0, 0.175, 0, potMat, true);
      addPart(new THREE.DodecahedronGeometry(0.32, 1), 0, 0.62, 0);
      addPart(new THREE.DodecahedronGeometry(0.22, 1), 0.16, 0.78, 0.1);
      addPart(new THREE.DodecahedronGeometry(0.2, 1), -0.15, 0.75, -0.08);
      break;
    }
    case "rug":
      addPart(new THREE.BoxGeometry(2.4, 0.025, 1.6), 0, 0.0125, 0);
      break;
    case "kitchen": {
      const topMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.2 });
      const sinkMat = new THREE.MeshStandardMaterial({ color: 0x94a3b8, metalness: 0.85, roughness: 0.25 });
      addPart(new THREE.BoxGeometry(2.2, 0.85, 0.7), 0, 0.425, 0);
      addPart(new THREE.BoxGeometry(2.24, 0.06, 0.74), 0, 0.88, 0, topMat, true);
      addPart(new THREE.BoxGeometry(0.55, 0.04, 0.45), -0.45, 0.91, 0, sinkMat, true);
      break;
    }
    case "fence": {
      for (let i = -2; i <= 2; i++) {
        addPart(new THREE.BoxGeometry(0.1, 0.9, 0.06), i * 0.4, 0.45, 0);
      }
      addPart(new THREE.BoxGeometry(1.9, 0.08, 0.04), 0, 0.3, 0.03);
      addPart(new THREE.BoxGeometry(1.9, 0.08, 0.04), 0, 0.68, 0.03);
      break;
    }
    default:
      addPart(new THREE.BoxGeometry(1, 1, 1), 0, 0.5, 0);
  }

  group.userData = {
    isP3DItem: true,
    type,
    name: p3dFindCatalogItem(type).name,
    color: colorHex,
    matType: matType || "matte",
    locked: false
  };
  return group;
}

function p3dRenderCatalog(cat) {
  p3dActiveCat = cat || p3dActiveCat;
  const grid = $("#p3dCatGrid");
  if (!grid) return;
  const list = P3D_CATALOG[p3dActiveCat] || [];
  grid.replaceChildren();
  list.forEach((item) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "p3d-item-card";
    btn.innerHTML = `<span class="p3d-item-ico">${item.ico}</span><span class="p3d-item-name">${escapeHTML(item.name)}</span>`;
    btn.addEventListener("click", () => p3dAddItem(item.type, item.color, item.mat));
    grid.appendChild(btn);
  });
  $$("#p3dCatTabs .p3d-cat-tab").forEach((t) => t.classList.toggle("is-on", t.dataset.cat === p3dActiveCat));
}

function openPlanner3D() {
  openModal("planner3dModal");
  if (window.innerWidth <= 900 && screen.orientation && typeof screen.orientation.lock === "function") {
    screen.orientation.lock("landscape").catch(() => {});
  }
  p3dRenderCatalog(p3dActiveCat);
  p3dBoot();
  setTimeout(p3dResize, 80);
}

async function p3dBoot() {
  if (p3d) {
    p3dResize();
    return;
  }
  const loading = $("#p3dLoading");
  if (loading) loading.classList.remove("hidden");

  try {
    const THREE = await import("three");
    const controlsMod = await import("three/addons/controls/OrbitControls.js");
    const transformMod = await import("three/addons/controls/TransformControls.js");

    const canvas = $("#p3dCanvas");
    if (!canvas) return;

    const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, preserveDrawingBuffer: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    if ("outputColorSpace" in renderer) renderer.outputColorSpace = THREE.SRGBColorSpace;

    const scene = new THREE.Scene();

    const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 200);
    camera.position.set(7.5, 6.8, 8.5);

    const orbit = new controlsMod.OrbitControls(camera, canvas);
    orbit.enableDamping = true;
    orbit.dampingFactor = 0.08;
    orbit.minDistance = 2;
    orbit.maxDistance = 35;
    orbit.maxPolarAngle = Math.PI / 2 - 0.02;
    orbit.screenSpacePanning = true;
    orbit.touches = { ONE: THREE.TOUCH.ROTATE, TWO: THREE.TOUCH.DOLLY_PAN };
    orbit.target.set(0, 0.5, 0);

    const transform = new transformMod.TransformControls(camera, canvas);
    transform.setSize(0.85);
    transform.addEventListener("dragging-changed", (event) => {
      orbit.enabled = !event.value;
      if (!event.value) p3dPushHistory();
    });
    transform.addEventListener("objectChange", () => {
      if (p3d && p3d.selected) {
        if (p3d.selected.position.y < 0) p3d.selected.position.y = 0;
        p3dSyncInspector();
        if (p3d.boxHelper) p3d.boxHelper.update();
      }
    });
    scene.add(transform);

    // Lighting
    scene.add(new THREE.HemisphereLight(0xffffff, 0x94a3b8, 1.15));
    const sun = new THREE.DirectionalLight(0xffffff, 1.45);
    sun.position.set(8, 14, 9);
    sun.castShadow = true;
    sun.shadow.mapSize.set(1024, 1024);
    sun.shadow.camera.near = 1;
    sun.shadow.camera.far = 40;
    const d = 12;
    sun.shadow.camera.left = -d;
    sun.shadow.camera.right = d;
    sun.shadow.camera.top = d;
    sun.shadow.camera.bottom = -d;
    scene.add(sun);

    // Floor & Grid
    const floorGeo = new THREE.PlaneGeometry(20, 20);
    const floorMat = new THREE.MeshStandardMaterial({ color: 0xe8ecf2, roughness: 0.9, metalness: 0.02 });
    const floor = new THREE.Mesh(floorGeo, floorMat);
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    scene.add(floor);

    const grid = new THREE.GridHelper(20, 40, 0x94a3b8, 0xcbd5e1);
    grid.position.y = 0.004;
    scene.add(grid);

    const boxHelper = new THREE.BoxHelper(new THREE.Object3D(), 0x10a37f);
    boxHelper.visible = false;
    scene.add(boxHelper);

    p3d = {
      THREE,
      scene,
      camera,
      renderer,
      orbit,
      transform,
      floor,
      grid,
      boxHelper,
      items: [],
      selected: null,
      snap: true,
      mode2D: false,
      history: [],
      historyIndex: -1,
      raycaster: new THREE.Raycaster(),
      pointer: new THREE.Vector2(),
      raf: 0
    };

    p3dSetSnap(true);
    p3dBindViewportPointer(canvas);
    p3dBindRotatedTouch(canvas);
    p3dResize();
    window.addEventListener("resize", p3dResize);

    // Load saved scene or starter template
    const saved = p3dLoadFromStorage();
    if (!saved) {
      p3dLoadTemplate(false);
    }

    const loop = () => {
      if (!p3d) return;
      p3d.raf = requestAnimationFrame(loop);
      p3d.orbit.update();
      if (p3d.boxHelper && p3d.boxHelper.visible && p3d.selected) {
        p3d.boxHelper.update();
      }
      p3d.renderer.render(p3d.scene, p3d.camera);
    };
    loop();

    if (loading) loading.classList.add("hidden");
  } catch (err) {
    console.error("Planner 3D error:", err);
    if (loading) loading.textContent = "Không tải được không gian 3D. Kiểm tra kết nối mạng và thử lại.";
  }
}

function p3dResize() {
  if (!p3d) return;
  const canvas = p3d.renderer.domElement;
  const vp = canvas.parentElement;
  const w = Math.max(100, vp?.clientWidth || canvas.clientWidth || 500);
  const h = Math.max(100, vp?.clientHeight || canvas.clientHeight || 400);
  p3d.renderer.setSize(w, h, false);
  p3d.camera.aspect = w / h;
  p3d.camera.updateProjectionMatrix();
}


function p3dIsCssRotated() {
  return window.innerWidth <= 900 && window.innerHeight > window.innerWidth;
}

function p3dBindRotatedTouch(canvas) {
  let prevTouches = [];
  let gestureActive = false;

  const copyTouches = (touchList) =>
    Array.from(touchList).map((t) => ({ id: t.identifier, x: t.clientX, y: t.clientY }));

  canvas.addEventListener("touchstart", (e) => {
    if (!p3d || !p3dIsCssRotated()) return;
    if (p3d.transform.dragging) return;
    gestureActive = true;
    p3d.orbit.enabled = false;
    prevTouches = copyTouches(e.touches);
  }, { passive: true });

  canvas.addEventListener("touchmove", (e) => {
    if (!p3d || !p3dIsCssRotated() || !gestureActive) return;
    if (p3d.transform.dragging) {
      prevTouches = copyTouches(e.touches);
      return;
    }
    e.preventDefault();

    const cur = copyTouches(e.touches);
    const THREE = p3d.THREE;
    const cam = p3d.camera;
    const target = p3d.orbit.target;

    if (cur.length === 1 && prevTouches.length === 1) {
      // 1 ngón: xoay camera theo hướng ngón tay (đã bù xoay 90 độ)
      const dx = cur[0].x - prevTouches[0].x;
      const dy = cur[0].y - prevTouches[0].y;
      const localDx = dy;
      const localDy = -dx;

      if (!p3d.mode2D) {
        const offset = cam.position.clone().sub(target);
        const sph = new THREE.Spherical().setFromVector3(offset);
        const h = Math.max(200, canvas.clientHeight || 360);
        sph.theta -= (localDx / h) * Math.PI * 1.25;
        sph.phi = Math.max(0.08, Math.min(Math.PI / 2 - 0.02, sph.phi - (localDy / h) * Math.PI * 1.05));
        offset.setFromSpherical(sph);
        cam.position.copy(target).add(offset);
        cam.lookAt(target);
      }
    } else if (cur.length >= 2 && prevTouches.length >= 2) {
      // 2 ngón: di chuyển vị trí camera theo ngón + chụm/mở để zoom
      const pmx = (prevTouches[0].x + prevTouches[1].x) * 0.5;
      const pmy = (prevTouches[0].y + prevTouches[1].y) * 0.5;
      const cmx = (cur[0].x + cur[1].x) * 0.5;
      const cmy = (cur[0].y + cur[1].y) * 0.5;

      const localDx = cmy - pmy;
      const localDy = -(cmx - pmx);

      const offset = cam.position.clone().sub(target);
      const dist = offset.length();
      const h = Math.max(200, canvas.clientHeight || 360);
      const panScale = (2 * dist * Math.tan((cam.fov * Math.PI) / 360)) / h;

      const right = new THREE.Vector3().setFromMatrixColumn(cam.matrix, 0);
      const up = new THREE.Vector3().setFromMatrixColumn(cam.matrix, 1);
      const panMove = new THREE.Vector3()
        .addScaledVector(right, -localDx * panScale)
        .addScaledVector(up, localDy * panScale);

      cam.position.add(panMove);
      target.add(panMove);

      const prevDist = Math.hypot(prevTouches[0].x - prevTouches[1].x, prevTouches[0].y - prevTouches[1].y);
      const curDist = Math.hypot(cur[0].x - cur[1].x, cur[0].y - cur[1].y);
      if (prevDist > 10 && curDist > 10) {
        const nextDist = Math.max(
          p3d.orbit.minDistance,
          Math.min(p3d.orbit.maxDistance, dist * (prevDist / curDist))
        );
        offset.copy(cam.position).sub(target).setLength(nextDist);
        cam.position.copy(target).add(offset);
      }
      cam.lookAt(target);
    }

    prevTouches = cur;
  }, { passive: false });

  const endTouch = (e) => {
    if (!p3d) return;
    prevTouches = copyTouches(e.touches);
    if (e.touches.length === 0) {
      gestureActive = false;
      if (!p3d.transform.dragging) p3d.orbit.enabled = true;
    }
  };
  canvas.addEventListener("touchend", endTouch, { passive: true });
  canvas.addEventListener("touchcancel", endTouch, { passive: true });
}

function p3dBindViewportPointer(canvas) {
  let downX = 0, downY = 0;
  canvas.addEventListener("pointerdown", (e) => {
    downX = e.clientX;
    downY = e.clientY;
  });
  canvas.addEventListener("pointerup", (e) => {
    if (!p3d || p3d.transform.dragging) return;
    const dist = Math.hypot(e.clientX - downX, e.clientY - downY);
    if (dist > 6) return; // Was orbiting/panning

    const rect = canvas.getBoundingClientRect();
    const cssRotated = window.innerWidth <= 900 && window.innerHeight > window.innerWidth;
    if (cssRotated) {
      p3d.pointer.x = ((e.clientY - rect.top) / rect.height) * 2 - 1;
      p3d.pointer.y = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    } else {
      p3d.pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      p3d.pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
    }
    p3d.raycaster.setFromCamera(p3d.pointer, p3d.camera);

    const hits = p3d.raycaster.intersectObjects(p3d.items, true);
    if (hits.length) {
      let obj = hits[0].object;
      while (obj && !obj.userData?.isP3DItem) obj = obj.parent;
      if (obj) {
        p3dSelect(obj);
        return;
      }
    }
    p3dSelect(null);
  });
}

function p3dSelect(obj) {
  if (!p3d) return;
  p3d.selected = obj || null;
  if (obj) {
    p3d.boxHelper.setFromObject(obj);
    p3d.boxHelper.visible = true;
    if (obj.userData.locked) {
      p3d.transform.detach();
    } else {
      p3d.transform.attach(obj);
    }
  } else {
    p3d.boxHelper.visible = false;
    p3d.transform.detach();
  }
  p3dSyncInspector();
}

function p3dSyncInspector() {
  const noSel = $("#p3dNoSel");
  const selPanel = $("#p3dSelPanel");
  if (!noSel || !selPanel) return;

  if (!p3d || !p3d.selected) {
    noSel.classList.remove("hidden");
    selPanel.classList.add("hidden");
    return;
  }

  noSel.classList.add("hidden");
  selPanel.classList.remove("hidden");

  const obj = p3d.selected;
  $("#p3dSelName").textContent = obj.userData.name || "Khối 3D";
  $("#p3dPosX").value = obj.position.x.toFixed(2);
  $("#p3dPosY").value = obj.position.y.toFixed(2);
  $("#p3dPosZ").value = obj.position.z.toFixed(2);

  let deg = Math.round(((obj.rotation.y * 180) / Math.PI) % 360);
  if (deg < 0) deg += 360;
  $("#p3dRotYRange").value = deg;
  $("#p3dRotYNum").value = deg;

  $("#p3dSclX").value = obj.scale.x.toFixed(2);
  $("#p3dSclY").value = obj.scale.y.toFixed(2);
  $("#p3dSclZ").value = obj.scale.z.toFixed(2);

  $("#p3dColorPicker").value = obj.userData.color || "#10a37f";
  $$("#p3dMatGrid .p3d-mat-btn").forEach((b) => {
    b.classList.toggle("is-on", b.dataset.mat === (obj.userData.matType || "matte"));
  });

  const lockBtn = $("#p3dLockBtn");
  if (lockBtn) {
    lockBtn.textContent = obj.userData.locked ? "🔒" : "🔓";
    lockBtn.title = obj.userData.locked ? "Đã khóa (bấm để mở)" : "Khóa vị trí";
  }
}

function p3dAddItem(type, color, mat, pos = null, rotY = 0, scl = null, skipHistory = false) {
  if (!p3d) return null;
  const info = p3dFindCatalogItem(type);
  const mesh = p3dBuildMesh(p3d.THREE, type, color || info.color, mat || info.mat);

  if (pos) {
    mesh.position.set(pos[0], pos[1], pos[2]);
  } else {
    const jitter = ((p3d.items.length % 5) - 2) * 0.45;
    mesh.position.set(jitter, 0, jitter);
  }
  mesh.rotation.y = rotY || 0;
  if (scl) mesh.scale.set(scl[0], scl[1], scl[2]);

  p3d.scene.add(mesh);
  p3d.items.push(mesh);

  if (!skipHistory) {
    p3dSelect(mesh);
    p3dPushHistory();
  }
  return mesh;
}

function p3dDeleteSelected() {
  if (!p3d || !p3d.selected) return;
  const target = p3d.selected;
  p3dSelect(null);
  p3d.scene.remove(target);
  p3d.items = p3d.items.filter((x) => x !== target);
  p3dPushHistory();
}

function p3dDuplicateSelected() {
  if (!p3d || !p3d.selected) return;
  const o = p3d.selected;
  p3dAddItem(
    o.userData.type,
    o.userData.color,
    o.userData.matType,
    [o.position.x + 0.6, o.position.y, o.position.z + 0.6],
    o.rotation.y,
    [o.scale.x, o.scale.y, o.scale.z],
    false
  );
  showToast("Đã nhân bản khối.");
}

function p3dSetSnap(on) {
  if (!p3d) return;
  p3d.snap = !!on;
  p3d.transform.setTranslationSnap(on ? 0.25 : null);
  p3d.transform.setRotationSnap(on ? (15 * Math.PI) / 180 : null);
  p3d.transform.setScaleSnap(on ? 0.1 : null);
  $("#p3dSnap")?.classList.toggle("is-on", p3d.snap);
}

function p3dSetViewMode(is2D) {
  if (!p3d) return;
  p3d.mode2D = !!is2D;
  $("#p3dView2D")?.classList.toggle("is-on", is2D);
  $("#p3dView3D")?.classList.toggle("is-on", !is2D);

  if (is2D) {
    p3d.camera.position.set(0, 14, 0.01);
    p3d.orbit.target.set(0, 0, 0);
    p3d.orbit.enableRotate = false;
  } else {
    p3d.camera.position.set(7.5, 6.8, 8.5);
    p3d.orbit.target.set(0, 0.5, 0);
    p3d.orbit.enableRotate = true;
  }
  p3d.orbit.update();
}

function p3dSerialize() {
  if (!p3d) return { floorColor: "#e8ecf2", items: [] };
  return {
    floorColor: "#" + p3d.floor.material.color.getHexString(),
    items: p3d.items.map((o) => ({
      type: o.userData.type,
      color: o.userData.color,
      matType: o.userData.matType,
      locked: !!o.userData.locked,
      pos: [+o.position.x.toFixed(3), +o.position.y.toFixed(3), +o.position.z.toFixed(3)],
      rotY: +o.rotation.y.toFixed(4),
      scl: [+o.scale.x.toFixed(3), +o.scale.y.toFixed(3), +o.scale.z.toFixed(3)]
    }))
  };
}

function p3dRestore(snapshot) {
  if (!p3d || !snapshot) return;
  p3dSelect(null);
  p3d.items.forEach((o) => p3d.scene.remove(o));
  p3d.items = [];

  if (snapshot.floorColor) {
    p3d.floor.material.color.set(snapshot.floorColor);
    const fc = $("#p3dFloorColor");
    if (fc) fc.value = snapshot.floorColor;
  }

  (snapshot.items || []).forEach((it) => {
    const obj = p3dAddItem(it.type, it.color, it.matType, it.pos, it.rotY, it.scl, true);
    if (obj) obj.userData.locked = !!it.locked;
  });
}

function p3dPushHistory() {
  if (!p3d) return;
  const snap = JSON.stringify(p3dSerialize());
  if (p3d.history[p3d.historyIndex] === snap) return;
  p3d.history = p3d.history.slice(0, p3d.historyIndex + 1);
  p3d.history.push(snap);
  if (p3d.history.length > 40) p3d.history.shift();
  p3d.historyIndex = p3d.history.length - 1;
  try { localStorage.setItem(P3D_STORAGE_KEY, snap); } catch {}
}

function p3dUndo() {
  if (!p3d || p3d.historyIndex <= 0) { showToast("Không thể hoàn tác thêm."); return; }
  p3d.historyIndex--;
  const snap = JSON.parse(p3d.history[p3d.historyIndex]);
  p3dRestore(snap);
  try { localStorage.setItem(P3D_STORAGE_KEY, p3d.history[p3d.historyIndex]); } catch {}
}

function p3dRedo() {
  if (!p3d || p3d.historyIndex >= p3d.history.length - 1) { showToast("Không có bước làm lại."); return; }
  p3d.historyIndex++;
  const snap = JSON.parse(p3d.history[p3d.historyIndex]);
  p3dRestore(snap);
  try { localStorage.setItem(P3D_STORAGE_KEY, p3d.history[p3d.historyIndex]); } catch {}
}

function p3dLoadFromStorage() {
  try {
    const raw = localStorage.getItem(P3D_STORAGE_KEY);
    if (!raw) return false;
    const data = JSON.parse(raw);
    if (!data || !Array.isArray(data.items) || !data.items.length) return false;
    p3dRestore(data);
    p3d.history = [raw];
    p3d.historyIndex = 0;
    return true;
  } catch {
    return false;
  }
}

function p3dLoadTemplate(announce = true) {
  if (!p3d) return;
  p3dRestore({
    floorColor: "#e8ecf2",
    items: [
      { type: "wall",   color: "#f1f5f9", matType: "matte", pos: [0, 0, -3],    rotY: 0,           scl: [2.2, 1, 1] },
      { type: "wall",   color: "#e2e8f0", matType: "matte", pos: [-3.2, 0, 0],  rotY: Math.PI / 2, scl: [2.0, 1, 1] },
      { type: "window", color: "#93c5fd", matType: "glass", pos: [-3.18, 0.8, 0], rotY: Math.PI / 2, scl: [1.3, 1, 1] },
      { type: "rug",    color: "#cbd5e1", matType: "matte", pos: [0.2, 0, 0.4], rotY: 0,           scl: [1.4, 1, 1.4] },
      { type: "sofa",   color: "#3b82f6", matType: "matte", pos: [0.2, 0, -1.8],rotY: 0,           scl: [1.1, 1, 1.1] },
      { type: "table",  color: "#b07d4f", matType: "matte", pos: [0.2, 0, -0.3],rotY: 0,           scl: [1, 1, 1] },
      { type: "tvstand",color: "#334155", matType: "gloss", pos: [0.2, 0, 2.2], rotY: Math.PI,     scl: [1, 1, 1] },
      { type: "plant",  color: "#22c55e", matType: "matte", pos: [-2.3, 0, -2.2],rotY: 0,          scl: [1.2, 1.2, 1.2] },
      { type: "lamp",   color: "#fde047", matType: "neon",  pos: [2.2, 0, -2.1],rotY: 0,           scl: [1, 1, 1] }
    ]
  });
  p3dPushHistory();
  if (announce) showToast("Đã nạp phòng mẫu.");
}

async function p3dExportGLB() {
  if (!p3d || !p3d.items.length) { showToast("Chưa có khối 3D nào để xuất."); return; }
  try {
    const expMod = await import("three/addons/exporters/GLTFExporter.js");
    const exporter = new expMod.GLTFExporter();
    const exportGroup = new p3d.THREE.Group();
    p3d.items.forEach((it) => exportGroup.add(it.clone()));
    exporter.parse(
      exportGroup,
      (result) => {
        const blob = new Blob([result], { type: "model/gltf-binary" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = "rika-design-3d.glb";
        document.body.appendChild(a);
        a.click();
        setTimeout(() => { URL.revokeObjectURL(url); a.remove(); }, 1000);
        showToast("Đã xuất file 3D (.glb).");
      },
      (err) => {
        console.error(err);
        showToast("Lỗi khi xuất file GLB.");
      },
      { binary: true }
    );
  } catch (err) {
    console.error(err);
    showToast("Không tải được bộ xuất GLB.");
  }
}

function initPlanner3DUIBindings() {
  if (p3dBindingsDone) return;
  p3dBindingsDone = true;

  // Catalog category tabs
  $$("#p3dCatTabs .p3d-cat-tab").forEach((tab) => {
    tab.addEventListener("click", () => p3dRenderCatalog(tab.dataset.cat));
  });

  // Transform modes
  $$(".p3d-gizmo-bar .p3d-tool").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (!p3d) return;
      const mode = btn.dataset.tmode || "translate";
      p3d.transform.setMode(mode);
      $$(".p3d-gizmo-bar .p3d-tool").forEach((b) => b.classList.toggle("is-on", b === btn));
    });
  });

  // View 2D / 3D
  $("#p3dView3D")?.addEventListener("click", () => p3dSetViewMode(false));
  $("#p3dView2D")?.addEventListener("click", () => p3dSetViewMode(true));

  // Topbar actions
  $("#p3dUndo")?.addEventListener("click", p3dUndo);
  $("#p3dRedo")?.addEventListener("click", p3dRedo);
  $("#p3dSnap")?.addEventListener("click", () => p3d && p3dSetSnap(!p3d.snap));
  $("#p3dTemplateBtn")?.addEventListener("click", () => p3dLoadTemplate(true));
  $("#p3dClearBtn")?.addEventListener("click", () => {
    if (!p3d || !p3d.items.length) return;
    p3dRestore({ items: [] });
    p3dPushHistory();
    showToast("Đã dọn trống cảnh 3D.");
  });
  $("#p3dExportGlb")?.addEventListener("click", p3dExportGLB);
  $("#p3dShot")?.addEventListener("click", () => {
    if (!p3d) return;
    const wasVis = p3d.boxHelper.visible;
    p3d.boxHelper.visible = false;
    p3d.transform.visible = false;
    p3d.renderer.render(p3d.scene, p3d.camera);
    const url = p3d.renderer.domElement.toDataURL("image/png");
    p3d.boxHelper.visible = wasVis;
    p3d.transform.visible = true;
    const a = document.createElement("a");
    a.href = url;
    a.download = "rika-planner-3d.png";
    document.body.appendChild(a);
    a.click();
    setTimeout(() => a.remove(), 500);
    showToast("Đã lưu ảnh thiết kế 3D.");
  });

  // Environment controls
  $("#p3dFloorColor")?.addEventListener("input", (e) => {
    if (!p3d) return;
    p3d.floor.material.color.set(e.target.value);
    p3dPushHistory();
  });
  $("#p3dShowGrid")?.addEventListener("change", (e) => {
    if (p3d) p3d.grid.visible = !!e.target.checked;
  });

  // Inspector controls
  const bindPos = (id, axis) => {
    $("#" + id)?.addEventListener("change", (e) => {
      if (!p3d || !p3d.selected || p3d.selected.userData.locked) return;
      const v = parseFloat(e.target.value);
      if (Number.isFinite(v)) {
        p3d.selected.position[axis] = axis === "y" ? Math.max(0, v) : v;
        p3dPushHistory();
      }
    });
  };
  bindPos("p3dPosX", "x");
  bindPos("p3dPosY", "y");
  bindPos("p3dPosZ", "z");

  const setRotDeg = (deg) => {
    if (!p3d || !p3d.selected || p3d.selected.userData.locked) return;
    const d = Math.max(0, Math.min(360, Number(deg) || 0));
    p3d.selected.rotation.y = (d * Math.PI) / 180;
    $("#p3dRotYRange").value = d;
    $("#p3dRotYNum").value = d;
  };
  $("#p3dRotYRange")?.addEventListener("input", (e) => setRotDeg(e.target.value));
  $("#p3dRotYRange")?.addEventListener("change", p3dPushHistory);
  $("#p3dRotYNum")?.addEventListener("change", (e) => { setRotDeg(e.target.value); p3dPushHistory(); });

  const bindScl = (id, axis) => {
    $("#" + id)?.addEventListener("change", (e) => {
      if (!p3d || !p3d.selected || p3d.selected.userData.locked) return;
      const v = Math.max(0.1, Math.min(20, parseFloat(e.target.value) || 1));
      p3d.selected.scale[axis] = v;
      p3dPushHistory();
    });
  };
  bindScl("p3dSclX", "x");
  bindScl("p3dSclY", "y");
  bindScl("p3dSclZ", "z");

  $("#p3dColorPicker")?.addEventListener("input", (e) => {
    if (!p3d || !p3d.selected) return;
    p3dApplyMaterialProps(p3d.selected, e.target.value, p3d.selected.userData.matType || "matte");
  });
  $("#p3dColorPicker")?.addEventListener("change", p3dPushHistory);

  $$("#p3dSwatches button").forEach((sw) => {
    sw.addEventListener("click", () => {
      if (!p3d || !p3d.selected) return;
      const col = sw.dataset.col;
      $("#p3dColorPicker").value = col;
      p3dApplyMaterialProps(p3d.selected, col, p3d.selected.userData.matType || "matte");
      p3dPushHistory();
    });
  });

  $$("#p3dMatGrid .p3d-mat-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (!p3d || !p3d.selected) return;
      const mat = btn.dataset.mat || "matte";
      p3dApplyMaterialProps(p3d.selected, p3d.selected.userData.color || "#10a37f", mat);
      $$("#p3dMatGrid .p3d-mat-btn").forEach((b) => b.classList.toggle("is-on", b === btn));
      p3dPushHistory();
    });
  });

  $("#p3dDupBtn")?.addEventListener("click", p3dDuplicateSelected);
  $("#p3dDelBtn")?.addEventListener("click", p3dDeleteSelected);
  $("#p3dLockBtn")?.addEventListener("click", () => {
    if (!p3d || !p3d.selected) return;
    p3d.selected.userData.locked = !p3d.selected.userData.locked;
    p3dSelect(p3d.selected);
    p3dPushHistory();
  });

  // Keyboard shortcuts while Planner 3D modal is open
  document.addEventListener("keydown", (e) => {
    const modal = $("#planner3dModal");
    if (!modal || modal.classList.contains("hidden") || !p3d) return;
    const tag = document.activeElement?.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA") return;

    if (e.key === "w" || e.key === "W") {
      $(`.p3d-tool[data-tmode="translate"]`)?.click();
    } else if (e.key === "e" || e.key === "E") {
      $(`.p3d-tool[data-tmode="rotate"]`)?.click();
    } else if (e.key === "r" || e.key === "R") {
      $(`.p3d-tool[data-tmode="scale"]`)?.click();
    } else if ((e.key === "Delete" || e.key === "Backspace") && p3d.selected) {
      e.preventDefault();
      p3dDeleteSelected();
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "d" && p3d.selected) {
      e.preventDefault();
      p3dDuplicateSelected();
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
      e.preventDefault();
      if (e.shiftKey) p3dRedo();
      else p3dUndo();
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "y") {
      e.preventDefault();
      p3dRedo();
    }
  });
}

/* Khởi động sau khi toàn bộ module PLUS đã sẵn sàng */
if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", initialize, { once: true });
} else {
  initialize();
}