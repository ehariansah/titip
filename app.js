import { initializeApp } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js";
import {
  getDatabase,
  ref,
  push,
  set,
  remove,
  onValue,
  off
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-database.js";

// Konfigurasi Firebase proyek titip-file
const firebaseConfig = {
  apiKey: "AIzaSyBVJdaiNyJPgixA4aanXVo9mpwF0naaEL8",
  authDomain: "titip-file.firebaseapp.com",
  databaseURL: "https://titip-file-default-rtdb.asia-southeast1.firebasedatabase.app",
  projectId: "titip-file",
  storageBucket: "titip-file.firebasestorage.app",
  messagingSenderId: "502820446525",
  appId: "1:502820446525:web:6796cd3087bee64ef6a554"
};

const app = initializeApp(firebaseConfig);
const db = getDatabase(app);

// Konstanta batas waktu & ukuran
const QUICK_TTL_MS = 10 * 60 * 1000;        // 10 menit (Quick Access)
const ROOM_TTL_MS = 24 * 60 * 60 * 1000;    // 24 jam (default Room Privat)
const ALLOWED_ROOM_TTLS = new Set([
  5 * 60 * 1000,
  10 * 60 * 1000,
  60 * 60 * 1000,
  6 * 60 * 60 * 1000,
  24 * 60 * 60 * 1000,
  7 * 24 * 60 * 60 * 1000
]);
const MAX_FILE_BYTES = 7 * 1024 * 1024;     // 7 MB (aman untuk batas 10 MB Realtime DB setelah Base64)
const MAX_TEXT_CHARS = 20000;               // Batas 20.000 karakter per klip teks
const ACTIVE_ROOM_STORAGE_KEY = "dititip_active_room";
const ROOM_HISTORY_STORAGE_KEY = "dititip_room_history";
const ROOM_SETTINGS_PREFIX = "dititip_room_settings_";
const E2EE_SALT_PREFIX = "dititip-e2ee-v1:";

// State Aplikasi
let currentRoomName = "";   // Nama asli room (case-sensitive)
let currentRoomHash = "";   // Hash SHA-256 untuk path database
let currentRoomKey = null;  // CryptoKey AES-GCM 256-bit (hanya ada di memori browser)
let currentFilesRef = null;
let currentClipsRef = null;
let filesMap = {};          // { id: { name, size, type, dataUrl, uploadedAt, expiresAt, burnAfter } }
let clipsMap = {};          // { id: { text, uploadedAt, expiresAt, burnAfter } }
let selectedIds = new Set();
let lastClickedIndex = -1;
let roomTooltipTimer = null;
let activeContextRoom = "";

// Elemen DOM Sidebar & Context Menu
const sidebar = document.getElementById("sidebar");
const sidebarBackdrop = document.getElementById("sidebarBackdrop");
const btnToggleSidebar = document.getElementById("btnToggleSidebar");
const sidebarQuickAccess = document.getElementById("sidebarQuickAccess");
const sidebarRoomsList = document.getElementById("sidebarRoomsList");
const roomContextMenu = document.getElementById("roomContextMenu");
const btnCtxPin = document.getElementById("btnCtxPin");
const ctxPinLabel = document.getElementById("ctxPinLabel");
const btnCtxDelete = document.getElementById("btnCtxDelete");

// Elemen DOM
const btnHome = document.getElementById("btnHome");
const roomForm = document.getElementById("roomForm");
const roomInput = document.getElementById("roomInput");
const roomTooltip = document.getElementById("roomTooltip");
const btnCloseRoomTooltip = document.getElementById("btnCloseRoomTooltip");
const modeBanner = document.getElementById("modeBanner");
const modeBadge = document.getElementById("modeBadge");
const modeDesc = document.getElementById("modeDesc");
const modeDescCard = document.getElementById("modeDescCard");
const btnCloseModeDesc = document.getElementById("btnCloseModeDesc");
const btnRoomSettings = document.getElementById("btnRoomSettings");
const btnShowQr = document.getElementById("btnShowQr");
const btnShareLink = document.getElementById("btnShareLink");
const shareBtnText = document.getElementById("shareBtnText");

// DOM Modal Pengaturan Room
const roomSettingsModal = document.getElementById("roomSettingsModal");
const btnCloseSettings = document.getElementById("btnCloseSettings");
const settingsModalSubtitle = document.getElementById("settingsModalSubtitle");
const roomTtlSelect = document.getElementById("roomTtlSelect");
const roomBurnFilesCheckbox = document.getElementById("roomBurnFilesCheckbox");
const roomBurnClipsCheckbox = document.getElementById("roomBurnClipsCheckbox");
const btnResetSettings = document.getElementById("btnResetSettings");
const btnSaveSettings = document.getElementById("btnSaveSettings");

if (btnCloseModeDesc && modeDescCard) {
  btnCloseModeDesc.addEventListener("click", () => {
    modeDescCard.classList.add("hidden");
  });
}

// DOM Bottom Navigation Bar (Mobile & Tablet)
const navMenu = document.getElementById("navMenu");
const navQuickAccess = document.getElementById("navQuickAccess");
const navPrivateRoom = document.getElementById("navPrivateRoom");
const navUpload = document.getElementById("navUpload");
const navShare = document.getElementById("navShare");

// DOM Quick Text / Live Clipboard
const quickTextInput = document.getElementById("quickTextInput");
const quickTextCounter = document.getElementById("quickTextCounter");
const btnSendText = document.getElementById("btnSendText");
const clipboardList = document.getElementById("clipboardList");

// DOM QR Modal
const qrModal = document.getElementById("qrModal");
const btnCloseQr = document.getElementById("btnCloseQr");
const qrModalSubtitle = document.getElementById("qrModalSubtitle");
const qrCodeContainer = document.getElementById("qrCodeContainer");
const qrUrlPreview = document.getElementById("qrUrlPreview");
const btnDownloadQr = document.getElementById("btnDownloadQr");
const btnCopyQrUrl = document.getElementById("btnCopyQrUrl");

const dropZone = document.getElementById("dropZone");
const dragOverlay = document.getElementById("dragOverlay");
const fileInput = document.getElementById("fileInput");
const folderInput = document.getElementById("folderInput");
const emptyState = document.getElementById("emptyState");
const explorerContainer = document.getElementById("explorerContainer");

const selectAllCheckbox = document.getElementById("selectAllCheckbox");
const totalCount = document.getElementById("totalCount");
const selectedCounter = document.getElementById("selectedCounter");
const selectionActions = document.getElementById("selectionActions");
const btnDownloadSelected = document.getElementById("btnDownloadSelected");
const btnDeleteSelected = document.getElementById("btnDeleteSelected");

const fileList = document.getElementById("fileList");
const uploadProgress = document.getElementById("uploadProgress");
const uploadProgressText = document.getElementById("uploadProgressText");
const toastEl = document.getElementById("toast");

// ==========================================
// PENGATURAN ROOM PRIVAT (SNAPSHOT PER ITEM)
// ==========================================
function getDefaultRoomSettings() {
  return {
    ttlMs: ROOM_TTL_MS,
    burnAfterDownload: false,
    burnAfterRead: false
  };
}

function loadRoomSettings(roomHash) {
  if (!roomHash) return getDefaultRoomSettings();
  try {
    const raw = localStorage.getItem(ROOM_SETTINGS_PREFIX + roomHash);
    if (!raw) return getDefaultRoomSettings();
    const parsed = JSON.parse(raw);
    const ttlMs = ALLOWED_ROOM_TTLS.has(Number(parsed.ttlMs))
      ? Number(parsed.ttlMs)
      : ROOM_TTL_MS;
    return {
      ttlMs,
      burnAfterDownload: Boolean(parsed.burnAfterDownload),
      burnAfterRead: Boolean(parsed.burnAfterRead)
    };
  } catch {
    return getDefaultRoomSettings();
  }
}

function saveRoomSettings(roomHash, settings) {
  if (!roomHash) return;
  try {
    localStorage.setItem(
      ROOM_SETTINGS_PREFIX + roomHash,
      JSON.stringify({
        ttlMs: ALLOWED_ROOM_TTLS.has(Number(settings.ttlMs))
          ? Number(settings.ttlMs)
          : ROOM_TTL_MS,
        burnAfterDownload: Boolean(settings.burnAfterDownload),
        burnAfterRead: Boolean(settings.burnAfterRead)
      })
    );
  } catch {}
}

function openRoomSettingsModal() {
  if (!currentRoomHash || !roomSettingsModal) return;
  const cfg = loadRoomSettings(currentRoomHash);
  settingsModalSubtitle.textContent = `Room "${currentRoomName}" — hanya berlaku untuk item baru setelah disimpan.`;
  roomTtlSelect.value = String(cfg.ttlMs);
  roomBurnFilesCheckbox.checked = cfg.burnAfterDownload;
  roomBurnClipsCheckbox.checked = cfg.burnAfterRead;
  roomSettingsModal.classList.remove("hidden");
}

function closeRoomSettingsModal() {
  if (!roomSettingsModal) return;
  roomSettingsModal.classList.add("hidden");
}

if (btnRoomSettings) {
  btnRoomSettings.addEventListener("click", openRoomSettingsModal);
}
if (btnCloseSettings) {
  btnCloseSettings.addEventListener("click", closeRoomSettingsModal);
}
if (roomSettingsModal) {
  roomSettingsModal.addEventListener("click", (e) => {
    if (e.target === roomSettingsModal) closeRoomSettingsModal();
  });
}
if (btnResetSettings) {
  btnResetSettings.addEventListener("click", () => {
    const def = getDefaultRoomSettings();
    roomTtlSelect.value = String(def.ttlMs);
    roomBurnFilesCheckbox.checked = def.burnAfterDownload;
    roomBurnClipsCheckbox.checked = def.burnAfterRead;
  });
}
if (btnSaveSettings) {
  btnSaveSettings.addEventListener("click", () => {
    if (!currentRoomHash) return;
    const ttlMs = Number(roomTtlSelect.value);
    const nextCfg = {
      ttlMs: ALLOWED_ROOM_TTLS.has(ttlMs) ? ttlMs : ROOM_TTL_MS,
      burnAfterDownload: roomBurnFilesCheckbox.checked,
      burnAfterRead: roomBurnClipsCheckbox.checked
    };
    saveRoomSettings(currentRoomHash, nextCfg);
    closeRoomSettingsModal();
    showToast("Pengaturan room disimpan untuk unggahan berikutnya.");
  });
}

// ==========================================
// ENKRIPSI END-TO-END OTOMATIS (AES-GCM 256)
// ==========================================
function bytesToBase64(bytes) {
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function base64ToBytes(base64) {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

async function deriveRoomKey(roomName) {
  const enc = new TextEncoder();
  const baseKey = await crypto.subtle.importKey(
    "raw",
    enc.encode(roomName),
    "PBKDF2",
    false,
    ["deriveKey"]
  );
  return crypto.subtle.deriveKey(
    {
      name: "PBKDF2",
      salt: enc.encode(E2EE_SALT_PREFIX + roomName),
      iterations: 100000,
      hash: "SHA-256"
    },
    baseKey,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"]
  );
}

async function encryptText(plainText, key) {
  const enc = new TextEncoder();
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipherBuffer = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    key,
    enc.encode(plainText)
  );
  return `${bytesToBase64(iv)}:${bytesToBase64(new Uint8Array(cipherBuffer))}`;
}

async function decryptText(payload, key) {
  if (!payload || !key || !payload.includes(":")) return payload;
  const [ivB64, cipherB64] = payload.split(":");
  const iv = base64ToBytes(ivB64);
  const cipherBytes = base64ToBytes(cipherB64);
  const plainBuffer = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv },
    key,
    cipherBytes
  );
  return new TextDecoder().decode(plainBuffer);
}

// ==========================================
// SIDEBAR, RIWAYAT ROOM & MENU KONTEKS
// ==========================================
function isMobileViewport() {
  return window.innerWidth <= 1024;
}

function closeRoomContextMenu() {
  if (!roomContextMenu) return;
  roomContextMenu.classList.add("hidden");
  activeContextRoom = "";
  document.querySelectorAll(".sidebar-room-row.menu-open").forEach((el) => {
    el.classList.remove("menu-open");
  });
}

function openRoomContextMenu(roomName, x, y, rowEl) {
  if (!roomContextMenu) return;
  closeRoomContextMenu();

  const rooms = loadRoomHistory();
  const target = rooms.find((item) => item.name === roomName);
  const isPinned = Boolean(target && target.pinned);

  activeContextRoom = roomName;
  ctxPinLabel.textContent = isPinned ? "Lepas Sematan" : "Sematkan";
  if (rowEl) rowEl.classList.add("menu-open");

  roomContextMenu.classList.remove("hidden");

  const menuW = roomContextMenu.offsetWidth || 160;
  const menuH = roomContextMenu.offsetHeight || 88;
  const posX = Math.min(x, window.innerWidth - menuW - 8);
  const posY = Math.min(y, window.innerHeight - menuH - 8);
  roomContextMenu.style.left = `${Math.max(8, posX)}px`;
  roomContextMenu.style.top = `${Math.max(8, posY)}px`;
}

if (btnCtxPin) {
  btnCtxPin.addEventListener("click", () => {
    if (!activeContextRoom) return;
    togglePinRoom(activeContextRoom);
    closeRoomContextMenu();
  });
}

if (btnCtxDelete) {
  btnCtxDelete.addEventListener("click", () => {
    if (!activeContextRoom) return;
    deleteRoomFromHistory(activeContextRoom);
    closeRoomContextMenu();
  });
}

document.addEventListener("click", (e) => {
  if (
    roomContextMenu &&
    !roomContextMenu.classList.contains("hidden") &&
    !roomContextMenu.contains(e.target) &&
    !e.target.closest(".sidebar-room-more")
  ) {
    closeRoomContextMenu();
  }
});

window.addEventListener("resize", closeRoomContextMenu);
if (sidebar) sidebar.addEventListener("scroll", closeRoomContextMenu);

function closeMobileSidebar() {
  closeRoomContextMenu();
  if (!sidebar || !sidebarBackdrop) return;
  sidebar.classList.remove("mobile-open");
  sidebarBackdrop.classList.add("hidden");
  if (navMenu) navMenu.classList.remove("active");
}

function toggleSidebar() {
  closeRoomContextMenu();
  if (!sidebar) return;
  if (isMobileViewport()) {
    const isOpen = sidebar.classList.toggle("mobile-open");
    sidebarBackdrop.classList.toggle("hidden", !isOpen);
    if (navMenu) navMenu.classList.toggle("active", isOpen);
  } else {
    sidebar.classList.toggle("collapsed");
  }
}

if (btnToggleSidebar) {
  btnToggleSidebar.addEventListener("click", toggleSidebar);
}
if (sidebarBackdrop) {
  sidebarBackdrop.addEventListener("click", closeMobileSidebar);
}

function loadRoomHistory() {
  try {
    const raw = localStorage.getItem(ROOM_HISTORY_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const now = Date.now();
    const valid = parsed.filter(
      (item) => item && item.name && (item.pinned || item.expiresAt > now)
    );
    if (valid.length !== parsed.length) {
      localStorage.setItem(ROOM_HISTORY_STORAGE_KEY, JSON.stringify(valid));
    }
    return valid;
  } catch {
    return [];
  }
}

function saveRoomHistory(list) {
  try {
    localStorage.setItem(ROOM_HISTORY_STORAGE_KEY, JSON.stringify(list));
  } catch {}
}

function saveRoomToHistory(roomName) {
  if (!roomName) return;
  const now = Date.now();
  const list = loadRoomHistory();
  const existingIndex = list.findIndex((item) => item.name === roomName);

  if (existingIndex === -1) {
    list.unshift({
      name: roomName,
      expiresAt: now + ROOM_TTL_MS,
      pinned: false
    });
    saveRoomHistory(list);
  }

  renderSidebarRooms();
}

function togglePinRoom(roomName) {
  const list = loadRoomHistory();
  const idx = list.findIndex((item) => item.name === roomName);
  if (idx === -1) return;

  list[idx].pinned = !list[idx].pinned;
  saveRoomHistory(list);
  renderSidebarRooms();
  showToast(
    list[idx].pinned
      ? `Room "${roomName}" disematkan.`
      : `Sematan room "${roomName}" dilepas.`
  );
}

function deleteRoomFromHistory(roomName) {
  const list = loadRoomHistory().filter((item) => item.name !== roomName);
  saveRoomHistory(list);
  renderSidebarRooms();
  showToast(`Room "${roomName}" dihapus dari sidebar.`);
}

function renderSidebarRooms() {
  if (!sidebarRoomsList || !sidebarQuickAccess) return;

  sidebarQuickAccess.classList.toggle("active", !currentRoomName);

  const rawRooms = loadRoomHistory();
  const pinnedRooms = rawRooms.filter((r) => r.pinned);
  const regularRooms = rawRooms.filter((r) => !r.pinned);
  const sortedRooms = [...pinnedRooms, ...regularRooms];

  sidebarRoomsList.innerHTML = "";

  sortedRooms.forEach((item) => {
    const row = document.createElement("div");
    row.className = "sidebar-room-row" + (currentRoomName === item.name ? " active" : "");

    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "sidebar-item";
    btn.title = item.name;

    btn.innerHTML = `
      <svg class="sidebar-icon" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
        <path d="M12 19H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h5l2 2h9a2 2 0 0 1 2 2v3.5"/>
        <rect x="15" y="14" width="7" height="6" rx="1"/>
        <path d="M16.5 14v-1.5a2 2 0 0 1 4 0V14"/>
      </svg>
      <span class="sidebar-label"></span>
      ${
        item.pinned
          ? `<svg class="sidebar-pin-icon" width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-label="Disematkan">
              <path d="M16 12V4h1V2H7v2h1v8l-2 2v2h5.2v6h1.6v-6H18v-2l-2-2z"/>
            </svg>`
          : ""
      }
    `;
    btn.querySelector(".sidebar-label").textContent = item.name;

    let longPressTimer = null;
    let longPressTriggered = false;

    const startPress = (e) => {
      if (!isMobileViewport()) return;
      longPressTriggered = false;
      const touch = e.touches ? e.touches[0] : e;
      const startX = touch.clientX;
      const startY = touch.clientY;
      longPressTimer = setTimeout(() => {
        longPressTriggered = true;
        if (navigator.vibrate) navigator.vibrate(25);
        openRoomContextMenu(item.name, startX, startY, row);
      }, 500);
    };

    const cancelPress = () => {
      clearTimeout(longPressTimer);
    };

    btn.addEventListener("touchstart", startPress, { passive: true });
    btn.addEventListener("touchend", cancelPress);
    btn.addEventListener("touchmove", cancelPress);
    btn.addEventListener("touchcancel", cancelPress);
    btn.addEventListener("contextmenu", (e) => {
      if (isMobileViewport()) e.preventDefault();
    });

    btn.addEventListener("click", () => {
      if (longPressTriggered) {
        longPressTriggered = false;
        return;
      }
      switchMode(item.name);
      if (isMobileViewport()) closeMobileSidebar();
    });

    const moreBtn = document.createElement("button");
    moreBtn.type = "button";
    moreBtn.className = "sidebar-room-more";
    moreBtn.title = "Opsi room";
    moreBtn.setAttribute("aria-label", `Opsi untuk room ${item.name}`);
    moreBtn.innerHTML = `
      <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor">
        <circle cx="12" cy="5" r="2"/>
        <circle cx="12" cy="12" r="2"/>
        <circle cx="12" cy="19" r="2"/>
      </svg>
    `;
    moreBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      const rect = moreBtn.getBoundingClientRect();
      openRoomContextMenu(item.name, rect.right - 4, rect.bottom + 4, row);
    });

    row.appendChild(btn);
    row.appendChild(moreBtn);
    sidebarRoomsList.appendChild(row);
  });
}

if (sidebarQuickAccess) {
  sidebarQuickAccess.addEventListener("click", () => {
    switchMode("");
    if (isMobileViewport()) closeMobileSidebar();
  });
}

// ==========================================
// POPUP PENUNJUK KOTAK ROOM (15 DETIK / SESI)
// ==========================================
function hideRoomTooltip() {
  if (!roomTooltip) return;
  roomTooltip.classList.add("hidden");
  clearTimeout(roomTooltipTimer);
}

function maybeShowRoomTooltip() {
  if (!roomTooltip) return;
  if (currentRoomName || sessionStorage.getItem("dititip_room_tip_seen")) {
    return;
  }
  sessionStorage.setItem("dititip_room_tip_seen", "1");
  roomTooltip.classList.remove("hidden");
  roomTooltipTimer = setTimeout(() => {
    hideRoomTooltip();
  }, 15000);
}

if (btnCloseRoomTooltip) {
  btnCloseRoomTooltip.addEventListener("click", hideRoomTooltip);
}
roomInput.addEventListener("focus", hideRoomTooltip);

async function sha256(text) {
  const encoder = new TextEncoder();
  const data = encoder.encode(text);
  const hashBuffer = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(hashBuffer))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function getActiveShareUrl() {
  return currentRoomName
    ? `${window.location.origin}${window.location.pathname}#room=${encodeURIComponent(currentRoomName)}`
    : `${window.location.origin}${window.location.pathname}`;
}

function showToast(msg) {
  toastEl.textContent = msg;
  toastEl.classList.remove("hidden");
  clearTimeout(toastEl._timer);
  toastEl._timer = setTimeout(() => {
    toastEl.classList.add("hidden");
  }, 3200);
}

function formatBytes(bytes) {
  if (bytes === 0) return "0 B";
  const k = 1024;
  const sizes = ["B", "KB", "MB", "GB"];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + " " + sizes[i];
}

function formatRemaining(ms) {
  if (ms <= 0) return "Menghapus...";
  const totalSec = Math.floor(ms / 1000);
  const hrs = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  if (hrs > 0) {
    return `${hrs}j ${String(mins).padStart(2, "0")}m`;
  }
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

function getFileIcon(name) {
  const ext = name.split(".").pop().toLowerCase();
  if (["jpg", "jpeg", "png", "gif", "webp", "svg"].includes(ext)) return "🖼️";
  if (["mp4", "mkv", "avi", "mov", "webm"].includes(ext)) return "🎬";
  if (["mp3", "wav", "ogg", "m4a"].includes(ext)) return "🎵";
  if (["zip", "rar", "7z", "tar", "gz"].includes(ext)) return "📦";
  if (["pdf"].includes(ext)) return "📕";
  if (["doc", "docx", "txt", "rtf"].includes(ext)) return "📄";
  if (["xls", "xlsx", "csv"].includes(ext)) return "📊";
  if (["ppt", "pptx"].includes(ext)) return "📽️";
  return "📁";
}

function updateBottomNavState(isPrivate) {
  if (!navQuickAccess || !navPrivateRoom) return;
  navQuickAccess.classList.toggle("active", !isPrivate);
  navPrivateRoom.classList.toggle("active", isPrivate);
}

function updateBottomNavUploadButton() {
  if (!navUpload) return;
  const hasSelection = selectedIds.size > 0;
  const iconEl = navUpload.querySelector(".fab-icon");
  const labelEl = navUpload.querySelector("span:last-child");

  if (hasSelection) {
    navUpload.classList.add("is-download");
    navUpload.setAttribute("aria-label", "Download");
    if (iconEl) {
      iconEl.innerHTML = `
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
          <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/>
          <polyline points="7 10 12 15 17 10"/>
          <line x1="12" y1="15" x2="12" y2="3"/>
        </svg>
      `;
    }
    if (labelEl) labelEl.textContent = "Download";
  } else {
    navUpload.classList.remove("is-download");
    navUpload.setAttribute("aria-label", "Upload");
    if (iconEl) {
      iconEl.innerHTML = `
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
          <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/>
          <polyline points="17 8 12 3 7 8"/>
          <line x1="12" y1="3" x2="12" y2="15"/>
        </svg>
      `;
    }
    if (labelEl) labelEl.textContent = "Upload";
  }
}

// Perpindahan Mode: Quick Access vs Room Privat
async function switchMode(roomName = "", preserveSearch = false) {
  if (currentFilesRef) off(currentFilesRef);
  if (currentClipsRef) off(currentClipsRef);

  filesMap = {};
  clipsMap = {};
  selectedIds.clear();
  lastClickedIndex = -1;
  updateBottomNavUploadButton();

  currentRoomName = roomName;
  const searchSuffix = preserveSearch ? window.location.search : "";

  if (!roomName) {
    try {
      localStorage.removeItem(ACTIVE_ROOM_STORAGE_KEY);
    } catch {}

    currentRoomHash = "";
    currentRoomKey = null;
    roomInput.value = "";
    currentFilesRef = ref(db, "quick_access");
    currentClipsRef = ref(db, "quick_clips");

    if (btnRoomSettings) btnRoomSettings.classList.add("hidden");
    closeRoomSettingsModal();

    modeBanner.classList.remove("is-private");
    if (modeDescCard) {
      modeDescCard.classList.remove("is-private", "hidden");
    }
    modeBadge.className = "badge badge-public";
    modeBadge.textContent = "QUICK ACCESS";
    modeDesc.innerHTML =
      "Halaman ini bersifat publik, jangan unggah file rahasia atau sensitif di sini! Gunakan room privat untuk mengirim file sensitif.";
    shareBtnText.textContent = "Bagikan";
    updateBottomNavState(false);
    renderSidebarRooms();

    history.replaceState(null, "", `${window.location.pathname}${searchSuffix}`);
  } else {
    try {
      localStorage.setItem(ACTIVE_ROOM_STORAGE_KEY, roomName);
    } catch {}

    saveRoomToHistory(roomName);
    hideRoomTooltip();
    currentRoomHash = await sha256(roomName);
    currentRoomKey = await deriveRoomKey(roomName);
    roomInput.value = roomName;
    currentFilesRef = ref(db, `rooms/${currentRoomHash}/files`);
    currentClipsRef = ref(db, `rooms/${currentRoomHash}/clips`);

    if (btnRoomSettings) btnRoomSettings.classList.remove("hidden");

    modeBanner.classList.add("is-private");
    if (modeDescCard) {
      modeDescCard.classList.add("is-private");
      modeDescCard.classList.remove("hidden");
    }
    modeBadge.className = "badge badge-private";
    modeBadge.textContent = `${roomName}`;
    modeDesc.innerHTML = `File dan teks yang dibagikan di sini hanya dapat diakses oleh perangkat lain yang membuka nama room yang sama.`;
    shareBtnText.textContent = "Bagikan Room";
    updateBottomNavState(true);

    history.replaceState(null, "", `${window.location.pathname}${searchSuffix}#room=${encodeURIComponent(roomName)}`);
  }

  const activeKey = currentRoomKey;
  const activeHash = currentRoomHash;

  onValue(currentFilesRef, async (snapshot) => {
    const val = snapshot.val() || {};
    const now = Date.now();
    const validFiles = {};

    for (const [id, item] of Object.entries(val)) {
      if (item.expiresAt && item.expiresAt <= now) {
        const expiredRef = activeHash
          ? ref(db, `rooms/${activeHash}/files/${id}`)
          : ref(db, `quick_access/${id}`);
        remove(expiredRef);
        continue;
      }

      if (item.encrypted && activeKey) {
        try {
          const decryptedName = await decryptText(item.name, activeKey);
          const decryptedDataUrl = await decryptText(item.dataUrl, activeKey);
          validFiles[id] = {
            ...item,
            name: decryptedName,
            dataUrl: decryptedDataUrl
          };
        } catch (err) {
          console.error("Gagal mendekripsi file:", id, err);
        }
      } else {
        validFiles[id] = item;
      }
    }

    if (activeHash !== currentRoomHash) return;
    filesMap = validFiles;

    for (const id of selectedIds) {
      if (!filesMap[id]) selectedIds.delete(id);
    }

    renderExplorer();
  });

  onValue(currentClipsRef, async (snapshot) => {
    const val = snapshot.val() || {};
    const now = Date.now();
    const validClips = {};

    for (const [id, item] of Object.entries(val)) {
      if (item.expiresAt && item.expiresAt <= now) {
        const expiredRef = activeHash
          ? ref(db, `rooms/${activeHash}/clips/${id}`)
          : ref(db, `quick_clips/${id}`);
        remove(expiredRef);
        continue;
      }

      if (item.encrypted && activeKey) {
        try {
          const decryptedText = await decryptText(item.text, activeKey);
          validClips[id] = {
            ...item,
            text: decryptedText
          };
        } catch (err) {
          console.error("Gagal mendekripsi teks:", id, err);
        }
      } else {
        validClips[id] = item;
      }
    }

    if (activeHash !== currentRoomHash) return;
    clipsMap = validClips;
    renderClipboard();
  });
}

// ==========================================
// QUICK TEXT / LIVE CLIPBOARD
// ==========================================
function updateQuickTextCounter() {
  if (!quickTextInput || !quickTextCounter) return;
  const len = quickTextInput.value.length;
  quickTextCounter.textContent = `${len} / ${MAX_TEXT_CHARS}`;
  quickTextCounter.classList.toggle("is-limit", len > MAX_TEXT_CHARS);
}

function autoResizeQuickText() {
  if (!quickTextInput) return;

  const originalValue = quickTextInput.value;
  const isUsingPlaceholder = originalValue === "";
  if (isUsingPlaceholder) {
    quickTextInput.value = quickTextInput.placeholder;
  }

  quickTextInput.style.height = "auto";
  const neededHeight = quickTextInput.scrollHeight;

  if (isUsingPlaceholder) {
    quickTextInput.value = "";
  }

  quickTextInput.style.height = `${neededHeight}px`;
  quickTextInput.style.overflowY = "hidden";
}

async function sendQuickText() {
  const text = quickTextInput.value.trim();
  if (!text) {
    showToast("Ketik atau tempel teks terlebih dahulu.");
    return;
  }
  if (text.length > MAX_TEXT_CHARS) {
    showToast("Teks terlalu panjang (maksimal 20.000 karakter).");
    return;
  }

  try {
    const now = Date.now();
    const isRoom = Boolean(currentRoomHash);
    const roomCfg = isRoom ? loadRoomSettings(currentRoomHash) : null;
    const ttl = isRoom ? roomCfg.ttlMs : QUICK_TTL_MS;
    const burnAfter = isRoom ? Boolean(roomCfg.burnAfterRead) : false;

    const targetRef = isRoom
      ? ref(db, `rooms/${currentRoomHash}/clips`)
      : ref(db, "quick_clips");

    const isEncrypted = Boolean(currentRoomKey);
    const payloadText = isEncrypted
      ? await encryptText(text, currentRoomKey)
      : text;

    const newClipRef = push(targetRef);
    await set(newClipRef, {
      text: payloadText,
      encrypted: isEncrypted,
      burnAfter,
      uploadedAt: now,
      expiresAt: now + ttl
    });

    quickTextInput.value = "";
    autoResizeQuickText();
    updateQuickTextCounter();
    showToast("Teks berhasil dikirim ke clipboard!");
  } catch (err) {
    console.error(err);
    showToast("Gagal mengirim teks.");
  }
}

function escapeHtml(text) {
  const div = document.createElement("div");
  div.textContent = text;
  return div.innerHTML;
}

function linkifyText(text) {
  const escaped = escapeHtml(text);
  const urlRegex = /\b((?:https?:\/\/|www\.)[^\s<]+)/gi;
  return escaped.replace(urlRegex, (url) => {
    const href = url.startsWith("http://") || url.startsWith("https://")
      ? url
      : `https://${url}`;
    return `<a href="${href}" target="_blank" rel="noopener noreferrer" class="clip-link">${url}</a>`;
  });
}

function renderClipboard() {
  const entries = Object.entries(clipsMap).sort(
    (a, b) => (b[1].uploadedAt || 0) - (a[1].uploadedAt || 0)
  );

  if (entries.length === 0) {
    clipboardList.classList.add("hidden");
    clipboardList.innerHTML = "";
    return;
  }

  clipboardList.classList.remove("hidden");
  clipboardList.innerHTML = "";

  entries.forEach(([id, item]) => {
    const row = document.createElement("div");
    row.className = "clip-item";

    const contentEl = document.createElement("div");
    contentEl.className = "clip-content";
    contentEl.innerHTML = linkifyText(item.text);

    const metaActions = document.createElement("div");
    metaActions.className = "clip-meta-actions";

    if (item.burnAfter) {
      const burnTag = document.createElement("span");
      burnTag.className = "burn-badge";
      burnTag.textContent = "1x baca";
      burnTag.title = "Otomatis terhapus setelah disalin";
      metaActions.appendChild(burnTag);
    }

    const ttlSpan = document.createElement("span");
    ttlSpan.className = "clip-ttl";
    ttlSpan.dataset.expires = item.expiresAt;
    ttlSpan.textContent = formatRemaining((item.expiresAt || Date.now()) - Date.now());

    const copyBtn = document.createElement("button");
    copyBtn.type = "button";
    copyBtn.className = "btn-clip-copy";
    copyBtn.textContent = "Salin";
    copyBtn.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(item.text);
        showToast("Teks disalin ke clipboard perangkat!");
      } catch {
        prompt("Salin teks berikut:", item.text);
      }

      if (item.burnAfter) {
        const targetRef = currentRoomHash
          ? ref(db, `rooms/${currentRoomHash}/clips/${id}`)
          : ref(db, `quick_clips/${id}`);
        await remove(targetRef);
      }
    });

    const delBtn = document.createElement("button");
    delBtn.type = "button";
    delBtn.className = "btn-clip-del";
    delBtn.title = "Hapus teks";
    delBtn.textContent = "✕";
    delBtn.addEventListener("click", async () => {
      const targetRef = currentRoomHash
        ? ref(db, `rooms/${currentRoomHash}/clips/${id}`)
        : ref(db, `quick_clips/${id}`);
      await remove(targetRef);
      showToast("Teks dihapus.");
    });

    metaActions.appendChild(ttlSpan);
    metaActions.appendChild(copyBtn);
    metaActions.appendChild(delBtn);

    row.appendChild(contentEl);
    row.appendChild(metaActions);
    clipboardList.appendChild(row);
  });
}

btnSendText.addEventListener("click", sendQuickText);
quickTextInput.addEventListener("input", () => {
  autoResizeQuickText();
  updateQuickTextCounter();
});
window.addEventListener("resize", autoResizeQuickText);
window.addEventListener("load", () => {
  autoResizeQuickText();
  updateQuickTextCounter();
});
autoResizeQuickText();
updateQuickTextCounter();

quickTextInput.addEventListener("keydown", (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
    e.preventDefault();
    sendQuickText();
  }
});

// ==========================================
// GENERATOR QR CODE OTOMATIS
// ==========================================
function openQrModal() {
  const url = getActiveShareUrl();
  qrCodeContainer.innerHTML = "";
  qrUrlPreview.textContent = url;

  qrModalSubtitle.textContent = currentRoomName
    ? "Pindai menggunakan perangkat lain untuk masuk ke Room Privat ini."
    : "Pindai menggunakan perangkat lain untuk membuka halaman ini.";

  new QRCode(qrCodeContainer, {
    text: url,
    width: 210,
    height: 210,
    colorDark: "#1e293b",
    colorLight: "#ffffff",
    correctLevel: QRCode.CorrectLevel.M
  });

  qrModal.classList.remove("hidden");
}

function closeQrModal() {
  qrModal.classList.add("hidden");
}

btnShowQr.addEventListener("click", openQrModal);
btnCloseQr.addEventListener("click", closeQrModal);

qrModal.addEventListener("click", (e) => {
  if (e.target === qrModal) closeQrModal();
});

btnCopyQrUrl.addEventListener("click", async () => {
  const url = getActiveShareUrl();
  try {
    await navigator.clipboard.writeText(url);
    showToast("Tautan berhasil disalin!");
  } catch {
    prompt("Salin tautan berikut:", url);
  }
});

btnDownloadQr.addEventListener("click", () => {
  const canvas = qrCodeContainer.querySelector("canvas");
  const img = qrCodeContainer.querySelector("img");
  let dataUrl = "";

  if (canvas) {
    dataUrl = canvas.toDataURL("image/png");
  } else if (img && img.src) {
    dataUrl = img.src;
  }

  if (!dataUrl) {
    showToast("Gagal menyiapkan gambar QR.");
    return;
  }

  const a = document.createElement("a");
  a.href = dataUrl;
  a.download = currentRoomName ? `QR-Room-${currentRoomName}.png` : "QR-TitipFile.png";
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  showToast("Gambar QR Code diunduh.");
});

// ==========================================
// FILE EXPLORER & UPLOAD
// ==========================================
function renderExplorer() {
  const entries = Object.entries(filesMap).sort(
    (a, b) => (b[1].uploadedAt || 0) - (a[1].uploadedAt || 0)
  );

  if (entries.length === 0) {
    emptyState.classList.remove("hidden");
    explorerContainer.classList.add("hidden");
    updateBottomNavUploadButton();
    return;
  }

  emptyState.classList.add("hidden");
  explorerContainer.classList.remove("hidden");

  totalCount.textContent = entries.length;
  fileList.innerHTML = "";

  entries.forEach(([id, item], index) => {
    const isSelected = selectedIds.has(id);
    const row = document.createElement("div");
    row.className = "file-row" + (isSelected ? " selected" : "");
    row.dataset.id = id;
    row.dataset.index = index;

    const remainingMs = (item.expiresAt || Date.now()) - Date.now();
    const burnBadgeHtml = item.burnAfter
      ? `<span class="burn-badge" title="Otomatis terhapus setelah diunduh">1x unduh</span>`
      : "";

    row.innerHTML = `
      <div class="col-check">
        <input type="checkbox" ${isSelected ? "checked" : ""} aria-label="Pilih ${item.name}" />
      </div>
      <div class="col-name" title="${item.name}">
        <span class="file-icon">${getFileIcon(item.name)}</span>
        <span>${item.name}</span>
        ${burnBadgeHtml}
      </div>
      <div class="col-size">${formatBytes(item.size || 0)}</div>
      <div class="col-ttl" data-expires="${item.expiresAt}">${formatRemaining(remainingMs)}</div>
    `;

    row.addEventListener("click", (e) => {
      const checkbox = row.querySelector("input[type='checkbox']");
      if (e.target === checkbox) {
        if (checkbox.checked) selectedIds.add(id);
        else selectedIds.delete(id);
        lastClickedIndex = index;
      } else if (e.shiftKey && lastClickedIndex !== -1) {
        const start = Math.min(lastClickedIndex, index);
        const end = Math.max(lastClickedIndex, index);
        for (let i = start; i <= end; i++) {
          selectedIds.add(entries[i][0]);
        }
      } else if (e.ctrlKey || e.metaKey) {
        if (selectedIds.has(id)) selectedIds.delete(id);
        else selectedIds.add(id);
        lastClickedIndex = index;
      } else {
        if (selectedIds.has(id) && selectedIds.size === 1) {
          selectedIds.clear();
        } else {
          selectedIds.clear();
          selectedIds.add(id);
        }
        lastClickedIndex = index;
      }
      renderExplorer();
    });

    fileList.appendChild(row);
  });

  updateToolbarSelection(entries.length);
  updateBottomNavUploadButton();
}

function updateToolbarSelection(totalItems) {
  const count = selectedIds.size;
  selectAllCheckbox.checked = totalItems > 0 && count === totalItems;
  selectAllCheckbox.indeterminate = count > 0 && count < totalItems;

  if (count > 0) {
    selectedCounter.textContent = `${count} dipilih`;
    selectedCounter.classList.remove("hidden");
    selectionActions.classList.remove("hidden");
  } else {
    selectedCounter.classList.add("hidden");
    selectionActions.classList.add("hidden");
  }
}

function fileToDataURL(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

async function uploadSingleBlob(blob, fileName, fileType) {
  if (blob.size > MAX_FILE_BYTES) {
    showToast(`Gagal: "${fileName}" melebihi batas maksimal 7 MB.`);
    return;
  }

  uploadProgress.classList.remove("hidden");
  uploadProgressText.textContent = currentRoomKey
    ? `Mengenkripsi & mengunggah ${fileName}...`
    : `Mengunggah ${fileName}...`;

  try {
    const dataUrl = await fileToDataURL(blob);
    const now = Date.now();
    const isRoom = Boolean(currentRoomHash);
    const roomCfg = isRoom ? loadRoomSettings(currentRoomHash) : null;
    const ttl = isRoom ? roomCfg.ttlMs : QUICK_TTL_MS;
    const burnAfter = isRoom ? Boolean(roomCfg.burnAfterDownload) : false;

    const targetRef = isRoom
      ? ref(db, `rooms/${currentRoomHash}/files`)
      : ref(db, "quick_access");

    const isEncrypted = Boolean(currentRoomKey);
    const payloadName = isEncrypted
      ? await encryptText(fileName, currentRoomKey)
      : fileName;
    const payloadDataUrl = isEncrypted
      ? await encryptText(dataUrl, currentRoomKey)
      : dataUrl;

    const newFileRef = push(targetRef);
    await set(newFileRef, {
      name: payloadName,
      size: blob.size,
      type: fileType || "application/octet-stream",
      dataUrl: payloadDataUrl,
      encrypted: isEncrypted,
      burnAfter,
      uploadedAt: now,
      expiresAt: now + ttl
    });
  } catch (err) {
    console.error(err);
    showToast(`Gagal mengunggah ${fileName}.`);
  } finally {
    uploadProgress.classList.add("hidden");
  }
}

async function handleFilesUpload(fileListObj) {
  const files = Array.from(fileListObj);
  if (!files.length) return;

  for (const file of files) {
    await uploadSingleBlob(file, file.name, file.type);
  }
  showToast(`${files.length} berkas berhasil diunggah.`);
}

async function handleFolderUpload(fileListObj) {
  const files = Array.from(fileListObj);
  if (!files.length) return;

  uploadProgress.classList.remove("hidden");
  uploadProgressText.textContent = "Memadatkan folder menjadi .zip...";

  try {
    const zip = new JSZip();
    const firstPath = files[0].webkitRelativePath || "Folder";
    const folderName = firstPath.split("/")[0] || "Folder";

    for (const file of files) {
      const relPath = file.webkitRelativePath || file.name;
      zip.file(relPath, file);
    }

    const zipBlob = await zip.generateAsync({ type: "blob" });
    await uploadSingleBlob(zipBlob, `${folderName}.zip`, "application/zip");
    showToast(`Folder "${folderName}.zip" berhasil diunggah.`);
  } catch (err) {
    console.error(err);
    showToast("Gagal memproses folder.");
    uploadProgress.classList.add("hidden");
  }
}

async function downloadSelectedFiles() {
  if (selectedIds.size === 0) return;

  const idsToDownload = Array.from(selectedIds);
  let delay = 0;
  let burnedCount = 0;

  for (const id of idsToDownload) {
    const item = filesMap[id];
    if (!item) continue;

    const currentDelay = delay;
    setTimeout(() => {
      const a = document.createElement("a");
      a.href = item.dataUrl;
      a.download = item.name;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
    }, currentDelay);
    delay += 250;

    if (item.burnAfter) {
      burnedCount++;
      setTimeout(async () => {
        const targetRef = currentRoomHash
          ? ref(db, `rooms/${currentRoomHash}/files/${id}`)
          : ref(db, `quick_access/${id}`);
        await remove(targetRef);
      }, currentDelay + 500);
    }
  }

  selectedIds.clear();
  updateBottomNavUploadButton();
  showToast(
    burnedCount > 0
      ? `Mengunduh ${idsToDownload.length} berkas (${burnedCount} dihapus setelah diunduh)...`
      : `Mengunduh ${idsToDownload.length} berkas...`
  );
}

async function deleteSelectedFiles() {
  if (selectedIds.size === 0) return;
  const count = selectedIds.size;

  for (const id of selectedIds) {
    const targetRef = currentRoomHash
      ? ref(db, `rooms/${currentRoomHash}/files/${id}`)
      : ref(db, `quick_access/${id}`);
    await remove(targetRef);
  }

  selectedIds.clear();
  updateBottomNavUploadButton();
  showToast(`${count} berkas dihapus.`);
}

// ==========================================
// WEB SHARE TARGET (KIRIMAN DARI MENU SHARE HP)
// ==========================================
async function processIncomingShare() {
  const params = new URLSearchParams(window.location.search);
  const shareErr = params.get("share_err");
  const isShared = params.get("shared") === "1";

  if (!isShared && !shareErr) return;

  const cleanUrl = `${window.location.pathname}${window.location.hash}`;
  history.replaceState(null, "", cleanUrl);

  if (shareErr) {
    showToast("Gagal membaca berkas yang dibagikan dari sistem.");
    return;
  }

  if (!("caches" in window)) return;

  uploadProgress.classList.remove("hidden");
  uploadProgressText.textContent = "Menyiapkan berkas kiriman...";
  await new Promise((resolve) => setTimeout(resolve, 450));

  try {
    const shareCache = await caches.open("dititip-share-temp");

    const manifestRes = await shareCache.match("./__shared_manifest.json");
    if (manifestRes) {
      const manifest = await manifestRes.json();
      const filesToUpload = [];

      for (const item of manifest) {
        const fileRes = await shareCache.match(item.key);
        if (fileRes) {
          const blob = await fileRes.blob();
          const fileObj = new File([blob], item.name, { type: item.type });
          filesToUpload.push(fileObj);
          await shareCache.delete(item.key);
        }
      }
      await shareCache.delete("./__shared_manifest.json");

      if (filesToUpload.length > 0) {
        await handleFilesUpload(filesToUpload);
        return;
      }
    }

    const textRes = await shareCache.match("./__shared_text.txt");
    if (textRes) {
      const sharedText = await textRes.text();
      await shareCache.delete("./__shared_text.txt");
      if (sharedText) {
        quickTextInput.value = sharedText;
        autoResizeQuickText();
        updateQuickTextCounter();
        showToast("Teks siap dikirim! Tekan 'Kirim Teks'.");
      }
    }
  } catch (err) {
    console.error("Gagal membaca file yang dibagikan:", err);
    showToast("Terjadi kesalahan saat memproses file kiriman.");
  } finally {
    uploadProgress.classList.add("hidden");
  }
}

// Event Listeners UI
btnHome.addEventListener("click", () => {
  switchMode("");
  if (isMobileViewport()) closeMobileSidebar();
});

if (navMenu) {
  navMenu.addEventListener("click", () => {
    toggleSidebar();
  });
}

if (navQuickAccess) {
  navQuickAccess.addEventListener("click", () => {
    closeMobileSidebar();
    if (currentRoomName) {
      switchMode("");
    }
    window.scrollTo({ top: 0, behavior: "smooth" });
  });
}

if (navPrivateRoom) {
  navPrivateRoom.addEventListener("click", () => {
    closeMobileSidebar();
    window.scrollTo({ top: 0, behavior: "smooth" });
    roomInput.focus();
    roomInput.select();
  });
}

if (navUpload) {
  navUpload.addEventListener("click", () => {
    closeMobileSidebar();
    if (selectedIds.size > 0) {
      downloadSelectedFiles();
    } else {
      fileInput.click();
    }
  });
}

if (navShare) {
  navShare.addEventListener("click", () => {
    closeMobileSidebar();
    btnShareLink.click();
  });
}

roomForm.addEventListener("submit", (e) => {
  e.preventDefault();
  const val = roomInput.value;
  if (!val) {
    showToast("Masukkan nama room terlebih dahulu.");
    return;
  }
  switchMode(val);
});

btnShareLink.addEventListener("click", async () => {
  const url = getActiveShareUrl();
  const shareData = {
    url: url
  };

  if (navigator.share) {
    try {
      await navigator.share(shareData);
      return;
    } catch (err) {
      if (err.name === "AbortError") return;
    }
  }

  try {
    await navigator.clipboard.writeText(url);
    showToast(
      currentRoomName
        ? "Tautan Room privat berhasil disalin!"
        : "Tautan Quick Access berhasil disalin!"
    );
  } catch {
    prompt("Salin tautan berikut:", url);
  }
});

document.getElementById("btnSelectFiles").addEventListener("click", () => fileInput.click());
document.getElementById("btnAddFiles").addEventListener("click", () => fileInput.click());
document.getElementById("btnSelectFolder").addEventListener("click", () => folderInput.click());
document.getElementById("btnAddFolder").addEventListener("click", () => folderInput.click());

fileInput.addEventListener("change", (e) => {
  handleFilesUpload(e.target.files);
  fileInput.value = "";
});

folderInput.addEventListener("change", (e) => {
  handleFolderUpload(e.target.files);
  folderInput.value = "";
});

selectAllCheckbox.addEventListener("change", (e) => {
  if (e.target.checked) {
    Object.keys(filesMap).forEach((id) => selectedIds.add(id));
  } else {
    selectedIds.clear();
  }
  renderExplorer();
});

btnDownloadSelected.addEventListener("click", downloadSelectedFiles);
btnDeleteSelected.addEventListener("click", deleteSelectedFiles);

// Drag & Drop Global
let dragCounter = 0;

window.addEventListener("dragenter", (e) => {
  e.preventDefault();
  dragCounter++;
  dragOverlay.classList.remove("hidden");
});

window.addEventListener("dragleave", (e) => {
  e.preventDefault();
  dragCounter--;
  if (dragCounter <= 0) {
    dragCounter = 0;
    dragOverlay.classList.add("hidden");
  }
});

window.addEventListener("dragover", (e) => {
  e.preventDefault();
});

window.addEventListener("drop", async (e) => {
  e.preventDefault();
  dragCounter = 0;
  dragOverlay.classList.add("hidden");

  const items = e.dataTransfer.items;
  if (items && items.length > 0 && items[0].webkitGetAsEntry) {
    const entry = items[0].webkitGetAsEntry();
    if (entry && entry.isDirectory) {
      uploadProgress.classList.remove("hidden");
      uploadProgressText.textContent = `Memadatkan folder "${entry.name}"...`;
      const zip = new JSZip();

      async function traverseDir(dirEntry, path = "") {
        const reader = dirEntry.createReader();
        const entries = await new Promise((res) => reader.readEntries(res));
        for (const ent of entries) {
          if (ent.isFile) {
            const file = await new Promise((res) => ent.file(res));
            zip.file(path + ent.name, file);
          } else if (ent.isDirectory) {
            await traverseDir(ent, path + ent.name + "/");
          }
        }
      }

      await traverseDir(entry, entry.name + "/");
      const zipBlob = await zip.generateAsync({ type: "blob" });
      await uploadSingleBlob(zipBlob, `${entry.name}.zip`, "application/zip");
      showToast(`Folder "${entry.name}.zip" berhasil diunggah.`);
      return;
    }
  }

  if (e.dataTransfer.files.length > 0) {
    handleFilesUpload(e.dataTransfer.files);
  }
});

// Paste File / Screenshot Langsung (Ctrl + V / Cmd + V)
window.addEventListener("paste", async (e) => {
  const clipboardData = e.clipboardData || window.clipboardData;
  if (!clipboardData) return;

  const pastedFiles = [];

  if (clipboardData.items && clipboardData.items.length > 0) {
    for (const item of clipboardData.items) {
      if (item.kind === "file") {
        const file = item.getAsFile();
        if (file) {
          if (!file.name || file.name === "image.png" || file.name === "blob") {
            const ext = (file.type && file.type.split("/")[1]) || "png";
            const now = new Date();
            const pad = (n) => String(n).padStart(2, "0");
            const stamp = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
            const namedFile = new File([file], `Screenshot-${stamp}.${ext}`, {
              type: file.type || "image/png"
            });
            pastedFiles.push(namedFile);
          } else {
            pastedFiles.push(file);
          }
        }
      }
    }
  } else if (clipboardData.files && clipboardData.files.length > 0) {
    for (const file of clipboardData.files) {
      pastedFiles.push(file);
    }
  }

  if (pastedFiles.length > 0) {
    e.preventDefault();
    await handleFilesUpload(pastedFiles);
  }
});

// Timer Penghitung Mundur Setiap Detik & Pembersih Otomatis (File + Clips)
setInterval(() => {
  const now = Date.now();
  let hasExpiredFile = false;
  let hasExpiredClip = false;

  document.querySelectorAll("[data-expires]").forEach((el) => {
    const expiresAt = Number(el.dataset.expires);
    const rem = expiresAt - now;
    if (rem <= 0) {
      if (el.classList.contains("col-ttl")) hasExpiredFile = true;
      if (el.classList.contains("clip-ttl")) hasExpiredClip = true;
    }
    el.textContent = formatRemaining(rem);
  });

  if (hasExpiredFile) {
    Object.entries(filesMap).forEach(([id, item]) => {
      if (item.expiresAt <= now) {
        const targetRef = currentRoomHash
          ? ref(db, `rooms/${currentRoomHash}/files/${id}`)
          : ref(db, `quick_access/${id}`);
        remove(targetRef);
      }
    });
  }

  if (hasExpiredClip) {
    Object.entries(clipsMap).forEach(([id, item]) => {
      if (item.expiresAt <= now) {
        const targetRef = currentRoomHash
          ? ref(db, `rooms/${currentRoomHash}/clips/${id}`)
          : ref(db, `quick_clips/${id}`);
        remove(targetRef);
      }
    });
  }
}, 1000);

// Bersihkan riwayat room di sidebar setiap menit jika ada yang sudah lewat 24 jam
setInterval(() => {
  renderSidebarRooms();
}, 60000);

// Inisialisasi dari URL (#room=...) & Cek Kiriman Menu Share
async function initFromUrl() {
  const params = new URLSearchParams(window.location.search);
  const isIncomingShare = params.get("shared") === "1" || params.get("share_err") === "1";

  const hash = window.location.hash;
  if (hash.startsWith("#room=")) {
    const roomFromUrl = decodeURIComponent(hash.slice(6));
    if (roomFromUrl) {
      await switchMode(roomFromUrl, isIncomingShare);
      await processIncomingShare();
      return;
    }
  }

  if (isIncomingShare) {
    let savedRoom = "";
    try {
      savedRoom = localStorage.getItem(ACTIVE_ROOM_STORAGE_KEY) || "";
    } catch {}

    if (savedRoom) {
      await switchMode(savedRoom, true);
      await processIncomingShare();
      return;
    }
  }

  await switchMode("", isIncomingShare);
  maybeShowRoomTooltip();
  await processIncomingShare();
}

initFromUrl();

// Pendaftaran Service Worker untuk PWA
if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("./sw.js").catch((err) => {
      console.error("Gagal mendaftarkan Service Worker:", err);
    });
  });
}
