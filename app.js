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
const QUICK_TTL_MS = 10 * 60 * 1000;        // 10 menit
const ROOM_TTL_MS = 24 * 60 * 60 * 1000;    // 24 jam
const MAX_FILE_BYTES = 7 * 1024 * 1024;     // 7 MB (aman untuk batas 10 MB Realtime DB setelah Base64)

// State Aplikasi
let currentRoomName = "";   // Nama asli room (case-sensitive)
let currentRoomHash = "";   // Hash SHA-256 untuk path database
let currentDbRef = null;
let filesMap = {};          // { id: { name, size, type, dataUrl, uploadedAt, expiresAt } }
let selectedIds = new Set();
let lastClickedIndex = -1;

// Elemen DOM
const btnHome = document.getElementById("btnHome");
const roomForm = document.getElementById("roomForm");
const roomInput = document.getElementById("roomInput");
const modeBanner = document.getElementById("modeBanner");
const modeBadge = document.getElementById("modeBadge");
const modeDesc = document.getElementById("modeDesc");
const btnShareLink = document.getElementById("btnShareLink");
const shareBtnText = document.getElementById("shareBtnText");
const btnExitRoom = document.getElementById("btnExitRoom");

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

// Utilitas: Hash SHA-256 untuk nama Room (case-sensitive)
async function sha256(text) {
  const encoder = new TextEncoder();
  const data = encoder.encode(text);
  const hashBuffer = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(hashBuffer))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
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

// Perpindahan Mode: Quick Access vs Room Privat
async function switchMode(roomName = "") {
  if (currentDbRef) {
    off(currentDbRef);
  }
  filesMap = {};
  selectedIds.clear();
  lastClickedIndex = -1;

  currentRoomName = roomName;

  if (!roomName) {
    currentRoomHash = "";
    roomInput.value = "";
    currentDbRef = ref(db, "quick_access");

    modeBanner.classList.remove("is-private");
    modeBadge.className = "badge badge-public";
    modeBadge.textContent = "QUICK ACCESS • PUBLIK";
    modeDesc.innerHTML =
      "<strong>Peringatan:</strong> Ruang publik terbuka. Jangan unggah file rahasia atau sensitif di sini! File otomatis terhapus dalam <strong>10 menit</strong>.";
    shareBtnText.textContent = "Bagikan Web Utama";
    btnExitRoom.classList.add("hidden");

    // Bersihkan hash URL tanpa reload
    history.replaceState(null, "", window.location.pathname);
  } else {
    currentRoomHash = await sha256(roomName);
    roomInput.value = roomName;
    currentDbRef = ref(db, `rooms/${currentRoomHash}/files`);

    modeBanner.classList.add("is-private");
    modeBadge.className = "badge badge-private";
    modeBadge.textContent = `ROOM PRIVAT`;
    modeDesc.innerHTML = `Terhubung ke room terproteksi. Seluruh berkas & room otomatis hangus dalam <strong>24 jam</strong>.`;
    shareBtnText.textContent = "Bagikan Tautan Room";
    btnExitRoom.classList.remove("hidden");

    // Simpan nama room di hash URL agar tautan bisa dibagikan langsung
    history.replaceState(null, "", `#room=${encodeURIComponent(roomName)}`);
  }

  // Dengarkan perubahan data secara real-time
  onValue(currentDbRef, (snapshot) => {
    const val = snapshot.val() || {};
    const now = Date.now();
    const validFiles = {};

    Object.entries(val).forEach(([id, item]) => {
      if (item.expiresAt && item.expiresAt <= now) {
        // Hapus otomatis item yang sudah kedaluwarsa
        const expiredRef = currentRoomHash
          ? ref(db, `rooms/${currentRoomHash}/files/${id}`)
          : ref(db, `quick_access/${id}`);
        remove(expiredRef);
      } else {
        validFiles[id] = item;
      }
    });

    filesMap = validFiles;

    // Bersihkan pilihan yang sudah tidak ada
    for (const id of selectedIds) {
      if (!filesMap[id]) selectedIds.delete(id);
    }

    renderExplorer();
  });
}

// Render Tampilan File Explorer
function renderExplorer() {
  const entries = Object.entries(filesMap).sort(
    (a, b) => (b[1].uploadedAt || 0) - (a[1].uploadedAt || 0)
  );

  if (entries.length === 0) {
    emptyState.classList.remove("hidden");
    explorerContainer.classList.add("hidden");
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

    row.innerHTML = `
      <div class="col-check">
        <input type="checkbox" ${isSelected ? "checked" : ""} aria-label="Pilih ${item.name}" />
      </div>
      <div class="col-name" title="${item.name}">
        <span class="file-icon">${getFileIcon(item.name)}</span>
        <span>${item.name}</span>
      </div>
      <div class="col-size">${formatBytes(item.size || 0)}</div>
      <div class="col-ttl" data-expires="${item.expiresAt}">${formatRemaining(remainingMs)}</div>
    `;

    // Klik pada baris untuk memilih (seperti File Explorer)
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
        // Klik biasa: toggle pilihan item agar mudah di HP maupun PC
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

// Proses Baca & Unggah File ke Firebase Realtime Database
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
  uploadProgressText.textContent = `Mengunggah ${fileName}...`;

  try {
    const dataUrl = await fileToDataURL(blob);
    const now = Date.now();
    const ttl = currentRoomHash ? ROOM_TTL_MS : QUICK_TTL_MS;

    const targetRef = currentRoomHash
      ? ref(db, `rooms/${currentRoomHash}/files`)
      : ref(db, "quick_access");

    const newFileRef = push(targetRef);
    await set(newFileRef, {
      name: fileName,
      size: blob.size,
      type: fileType || "application/octet-stream",
      dataUrl: dataUrl,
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

// Unggah daftar file biasa
async function handleFilesUpload(fileListObj) {
  const files = Array.from(fileListObj);
  if (!files.length) return;

  for (const file of files) {
    await uploadSingleBlob(file, file.name, file.type);
  }
  showToast(`${files.length} berkas berhasil diunggah.`);
}

// Unggah folder (otomatis dikemas menjadi .zip)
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

// Download File Terpilih
function downloadSelectedFiles() {
  if (selectedIds.size === 0) return;

  let delay = 0;
  selectedIds.forEach((id) => {
    const item = filesMap[id];
    if (!item) return;

    setTimeout(() => {
      const a = document.createElement("a");
      a.href = item.dataUrl;
      a.download = item.name;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
    }, delay);
    delay += 250; // Jeda singkat agar browser tidak memblokir multi-download
  });

  showToast(`Mengunduh ${selectedIds.size} berkas...`);
}

// Hapus File Terpilih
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
  showToast(`${count} berkas dihapus.`);
}

// Event Listeners UI
btnHome.addEventListener("click", () => switchMode(""));
btnExitRoom.addEventListener("click", () => switchMode(""));

roomForm.addEventListener("submit", (e) => {
  e.preventDefault();
  const val = roomInput.value; // Sengaja tidak di-trim agar spasi juga akurat jika dipakai
  if (!val) {
    showToast("Masukkan nama room terlebih dahulu.");
    return;
  }
  switchMode(val);
});

btnShareLink.addEventListener("click", async () => {
  const url = currentRoomName
    ? `${window.location.origin}${window.location.pathname}#room=${encodeURIComponent(currentRoomName)}`
    : `${window.location.origin}${window.location.pathname}`;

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

// Tombol Pilih File & Folder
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

// Select All Checkbox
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

// Drag & Drop Global (Mendukung File maupun Folder yang diseret langsung)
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
      // Kemas folder yang di-drop menjadi .zip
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

// Timer Penghitung Mundur Setiap Detik & Pembersih Otomatis
setInterval(() => {
  const now = Date.now();
  let hasExpired = false;

  document.querySelectorAll(".col-ttl").forEach((el) => {
    const expiresAt = Number(el.dataset.expires);
    const rem = expiresAt - now;
    if (rem <= 0) {
      hasExpired = true;
    }
    el.textContent = formatRemaining(rem);
  });

  if (hasExpired) {
    Object.entries(filesMap).forEach(([id, item]) => {
      if (item.expiresAt <= now) {
        const targetRef = currentRoomHash
          ? ref(db, `rooms/${currentRoomHash}/files/${id}`)
          : ref(db, `quick_access/${id}`);
        remove(targetRef);
      }
    });
  }
}, 1000);

// Cek apakah dibuka melalui tautan Room (#room=...)
function initFromUrl() {
  const hash = window.location.hash;
  if (hash.startsWith("#room=")) {
    const roomFromUrl = decodeURIComponent(hash.slice(6));
    if (roomFromUrl) {
      switchMode(roomFromUrl);
      return;
    }
  }
  switchMode("");
}

initFromUrl();
