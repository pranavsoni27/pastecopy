import "./style.css";
import { createClient } from "@supabase/supabase-js";

const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL || "https://hwpmiqmldjqjidjxivsa.supabase.co";
const SUPABASE_ANON_KEY =
  import.meta.env.VITE_SUPABASE_ANON_KEY || "sb_publishable_JEnZMZe8A7p7ZO_OlMA7Rw_znYrGWW_";
const STORAGE_BUCKET = "shared-files";
const MAX_FILE_SIZE = 5 * 1024 * 1024 * 1024;
const MAX_IMAGE_SIZE = 20 * 1024 * 1024;
const MAX_IMAGE_DATA_URL_SIZE = 700 * 1024;
const IMAGE_EXTENSIONS = new Set([
  "avif", "bmp", "gif", "heic", "heif", "ico", "jfif", "jpe", "jpeg",
  "jpg", "jxl", "png", "psd", "svg", "tif", "tiff", "webp",
]);
const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

const roomInput = document.getElementById("roomInput");
const pasteArea = document.getElementById("pasteArea");
const sendBtn = document.getElementById("sendBtn");
const shareBtn = document.getElementById("shareBtn");
const historyList = document.getElementById("historyList");
const statusEl = document.getElementById("status");
const charCount = document.getElementById("charCount");
const toast = document.getElementById("toast");
const deleteModalBackdrop = document.getElementById("deleteModalBackdrop");
const deleteModal = document.getElementById("deleteModal");
const deleteModalPreview = document.getElementById("deleteModalPreview");
const deleteModalCancel = document.getElementById("deleteModalCancel");
const deleteModalConfirm = document.getElementById("deleteModalConfirm");
const deleteModalError = document.getElementById("deleteModalError");
const textComposer = document.getElementById("textComposer");
const fileComposer = document.getElementById("fileComposer");
const fileInput = document.getElementById("fileInput");
const fileHelp = document.getElementById("fileHelp");
const dropZone = document.getElementById("dropZone");
const dropZoneText = document.getElementById("dropZoneText");
const selectFileBtn = document.getElementById("selectFileBtn");
const selectedFile = document.getElementById("selectedFile");
const selectedFileName = document.getElementById("selectedFileName");
const selectedFileSize = document.getElementById("selectedFileSize");
const uploadProgress = document.getElementById("uploadProgress");
const progressBar = document.getElementById("progressBar");
const progressText = document.getElementById("progressText");
const charCountLabel = document.getElementById("charCount");

let pendingDeleteClipId = null;
let deleteTriggerButton = null;
let selectedMode = "text";
let selectedUploadFile = null;
let isUploading = false;
let pendingUpload = null;

let pollTimer = null;
let currentRoom = getRoomFromUrl();
let lastKnownClips = [];
let timerIntervals = new Map();

function getRoomFromUrl() {
  const params = new URLSearchParams(window.location.search);
  const room = (params.get("room") || "default").trim().slice(0, 32);
  return room.replace(/[^a-zA-Z0-9-_]/g, "") || "default";
}

function setRoomInUrl(room) {
  const url = new URL(window.location.href);
  url.searchParams.set("room", room);
  window.history.replaceState({}, "", url);
}

function showToast(message) {
  toast.textContent = message;
  toast.classList.add("show");
  clearTimeout(showToast._timer);
  showToast._timer = setTimeout(() => toast.classList.remove("show"), 2200);
}

function setStatus(state, text) {
  statusEl.className = `status ${state}`;
  statusEl.querySelector(".status-text").textContent = text;
}

function formatTime(iso) {
  const date = new Date(iso);
  return date.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function parseAsset(content) {
  if (typeof content !== "string" || !content.startsWith("{")) return null;
  try {
    const asset = JSON.parse(content);
    const objectPath = asset.objectKey || asset.objectPath;
    if (
      asset &&
      typeof objectPath === "string" &&
      /^[a-zA-Z0-9_-]{1,32}\/[a-f0-9-]+\.[a-z0-9]{1,10}$/i.test(objectPath) &&
      typeof asset.fileName === "string" &&
      Number.isFinite(asset.size)
    ) {
      return { ...asset, objectPath };
    }
  } catch {
    return null;
  }
  return null;
}

function assetUrl(objectPath, downloadName = null) {
  const encodedPath = objectPath.split("/").map(encodeURIComponent).join("/");
  const url = new URL(
    `/storage/v1/object/public/${STORAGE_BUCKET}/${encodedPath}`,
    SUPABASE_URL
  );
  if (downloadName) url.searchParams.set("download", downloadName);
  return url.toString();
}

function formatFileSize(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function renderHistory(clips) {
  timerIntervals.forEach((interval) => clearInterval(interval));
  timerIntervals.clear();

  if (!clips.length) {
    historyList.innerHTML =
      '<li class="empty-state">No clipboard history yet — paste something to get started.</li>';
    return;
  }

  historyList.innerHTML = clips
    .map((clip, index) => {
      const asset = parseAsset(clip.content);
      const preview =
        clip.type === "image"
          ? `<img src="${escapeAttr(asset ? assetUrl(asset.objectPath) : clip.content)}" alt="Shared image" class="clip-image" />`
          : clip.type === "file"
            ? `<div class="file-preview"><span aria-hidden="true">📦</span><div><p class="clip-content">${escapeHtml(asset?.fileName || "Shared ZIP file")}</p><span class="file-size">${asset ? formatFileSize(asset.size) : ""}</span></div></div>`
            : `<p class="clip-content">${escapeHtml(clip.content)}</p>`;
      const actions =
        clip.type === "file" && asset
          ? asset.provider === "r2"
            ? `<button type="button" class="btn btn-ghost download-btn" data-clip-id="${escapeAttr(clip.id)}">Download</button>`
            : `<a class="btn btn-ghost" href="${escapeAttr(assetUrl(asset.objectPath, asset.fileName))}" download="${escapeAttr(asset.fileName)}">Download</a>`
          : `<button type="button" class="btn btn-ghost copy-btn" data-content="${escapeAttr(clip.content)}" data-type="${clip.type || "text"}">Copy</button>`;

      return `
      <li class="history-item" style="animation-delay: ${index * 40}ms" data-clip-id="${escapeAttr(clip.id)}">
        <div>
          ${preview}
          <div class="clip-meta">
            <span>${formatTime(clip.createdAt)}</span>
            <span class="timer" data-expires-at="${clip.expiresAt}" data-clip-id="${escapeAttr(clip.id)}">Loading...</span>
          </div>
        </div>
        <div class="history-actions">
          ${actions}
          <button type="button" class="btn btn-ghost delete-btn" data-clip-id="${escapeAttr(clip.id)}" data-clip-content="${escapeAttr(clip.content)}" aria-label="Delete item">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <polyline points="3 6 5 6 21 6"></polyline>
              <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path>
            </svg>
          </button>
        </div>
      </li>
    `;
    })
    .join("");

  historyList.querySelectorAll(".copy-btn").forEach((btn) => {
    btn.addEventListener("click", () => copyText(btn.dataset.content, btn.dataset.type));
  });

  historyList.querySelectorAll(".download-btn").forEach((btn) => {
    btn.addEventListener("click", () => downloadZip(btn.dataset.clipId));
  });

  historyList.querySelectorAll(".delete-btn").forEach((btn) => {
    btn.addEventListener("click", () => openDeleteModal(btn.dataset.clipId, btn.dataset.clipContent));
  });

  historyList.querySelectorAll(".timer").forEach((timerEl) => {
    const expiresAt = timerEl.dataset.expiresAt;
    const clipId = timerEl.dataset.clipId;
    startCountdown(timerEl, expiresAt, clipId);
  });
}

function escapeHtml(text) {
  return String(text)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function escapeAttr(text) {
  return escapeHtml(text).replace(/'/g, "&#39;");
}

function startCountdown(timerEl, expiresAt, clipId) {
  const updateTimer = () => {
    const now = new Date();
    const expires = new Date(expiresAt);
    const remaining = expires - now;

    if (remaining <= 0) {
      timerEl.textContent = "Expired";
      timerEl.classList.add("expired");
      clearInterval(timerIntervals.get(clipId));
      timerIntervals.delete(clipId);
      return;
    }

    const minutes = Math.floor(remaining / 60000);
    const seconds = Math.floor((remaining % 60000) / 1000);
    timerEl.textContent = `• Expires in ${minutes}:${seconds.toString().padStart(2, '0')}`;
  };

  updateTimer();
  const interval = setInterval(updateTimer, 1000);
  timerIntervals.set(clipId, interval);
}

function openDeleteModal(clipId, clipContent) {
  pendingDeleteClipId = clipId;
  deleteTriggerButton = document.activeElement;

  const preview = clipContent.length > 80 ? clipContent.slice(0, 80) + "…" : clipContent;
  deleteModalPreview.textContent = `"${preview}"`;
  deleteModalError.textContent = "";
  deleteModalError.classList.remove("show");

  deleteModalBackdrop.classList.remove("hidden");
  deleteModalBackdrop.setAttribute("aria-hidden", "false");
  deleteModalConfirm.disabled = false;
  deleteModalCancel.disabled = false;
  deleteModalConfirm.querySelector(".btn-text").classList.remove("hidden");
  deleteModalConfirm.querySelector(".btn-loading").classList.add("hidden");

  deleteModalCancel.focus();

  document.addEventListener("keydown", handleModalKeydown);
}

function closeDeleteModal() {
  deleteModalBackdrop.classList.add("hidden");
  deleteModalBackdrop.setAttribute("aria-hidden", "true");
  pendingDeleteClipId = null;

  document.removeEventListener("keydown", handleModalKeydown);

  if (deleteTriggerButton) {
    deleteTriggerButton.focus();
    deleteTriggerButton = null;
  }
}

function handleModalKeydown(e) {
  if (e.key === "Escape") {
    closeDeleteModal();
    return;
  }

  if (e.key === "Tab") {
    e.preventDefault();
    const focusableElements = deleteModal.querySelectorAll(
      'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])'
    );
    const firstElement = focusableElements[0];
    const lastElement = focusableElements[focusableElements.length - 1];

    if (e.shiftKey) {
      if (document.activeElement === firstElement) {
        lastElement.focus();
      }
    } else {
      if (document.activeElement === lastElement) {
        firstElement.focus();
      }
    }
  }
}

async function confirmDelete() {
  if (!pendingDeleteClipId) return;

  deleteModalConfirm.disabled = true;
  deleteModalCancel.disabled = true;
  deleteModalConfirm.querySelector(".btn-text").classList.add("hidden");
  deleteModalConfirm.querySelector(".btn-loading").classList.remove("hidden");
  deleteModalError.textContent = "";
  deleteModalError.classList.remove("show");

  try {
    const itemElement = historyList.querySelector(`[data-clip-id="${pendingDeleteClipId}"]`);

    if (itemElement) {
      itemElement.style.opacity = "0";
      itemElement.style.transform = "translateX(-20px)";
      itemElement.style.transition = "opacity 0.25s ease, transform 0.25s ease";
    }

    const clipToDelete = lastKnownClips.find((clip) => clip.id === pendingDeleteClipId);
    const legacyAsset = clipToDelete ? parseAsset(clipToDelete.content) : null;
    const res = await fetch(
      `/api/rooms/${encodeURIComponent(currentRoom)}/clips/${encodeURIComponent(pendingDeleteClipId)}`,
      { method: "DELETE" }
    );
    if (!res.ok) throw new Error("Failed to delete");
    const data = await res.json();
    renderHistory(data.clips || []);
    lastKnownClips = data.clips || [];

    let cleanupFailed = Boolean(data.cleanupWarning);
    if (legacyAsset && legacyAsset.provider !== "r2") {
      try {
        const { error } = await supabase.storage
          .from(STORAGE_BUCKET)
          .remove([legacyAsset.objectPath]);
        if (error) throw error;
      } catch (error) {
        console.error("Legacy file cleanup error:", error);
        cleanupFailed = true;
      }
    }

    closeDeleteModal();
    showToast(cleanupFailed ? "Item deleted; file cleanup failed" : "Item deleted");
  } catch (error) {
    deleteModalConfirm.disabled = false;
    deleteModalCancel.disabled = false;
    deleteModalConfirm.querySelector(".btn-text").classList.remove("hidden");
    deleteModalConfirm.querySelector(".btn-loading").classList.add("hidden");
    deleteModalError.textContent = "Couldn't delete, please try again.";
    deleteModalError.classList.add("show");

    const itemElement = historyList.querySelector(`[data-clip-id="${pendingDeleteClipId}"]`);
    if (itemElement) {
      itemElement.style.opacity = "1";
      itemElement.style.transform = "translateY(0)";
    }
  }
}

async function copyText(text, type = "text") {
  try {
    if (type === "image") {
      const asset = parseAsset(text);
      const response = await fetch(asset ? assetUrl(asset.objectPath) : text);
      const blob = await response.blob();
      await navigator.clipboard.write([
        new ClipboardItem({ [blob.type]: blob })
      ]);
      showToast("Image copied to clipboard");
    } else {
      await navigator.clipboard.writeText(text);
      showToast("Copied to clipboard");
    }
  } catch (error) {
    console.error("Copy error:", error);
    // Fallback for text
    if (type === "text") {
      const ta = document.createElement("textarea");
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      document.body.removeChild(ta);
      showToast("Copied to clipboard");
    } else {
      showToast("Failed to copy image");
    }
  }
}

async function fetchHistory(room, { silent = false } = {}) {
  const res = await fetch(`/api/rooms/${encodeURIComponent(room)}/clips`);
  const data = await res.json();
  const clips = data.clips || [];

  const changed = JSON.stringify(clips) !== JSON.stringify(lastKnownClips);

  if (!silent || changed) {
    renderHistory(clips);
  }

  lastKnownClips = clips;
  return clips;
}

// --- FIX: poll every 15s, and only while the tab is actually visible ---
const POLL_INTERVAL = 15000;

function startPolling(room) {
  stopPolling();
  pollTimer = setInterval(async () => {
    if (document.hidden) return; // skip the request entirely if tab isn't visible
    try {
      await fetchHistory(room, { silent: true });
    } catch (e) {
      console.error("Polling error:", e);
    }
  }, POLL_INTERVAL);
}

function stopPolling() {
  if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
}

// When the user comes back to the tab, do one immediate fetch to catch up,
// instead of waiting for the next interval tick.
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) {
    fetchHistory(currentRoom, { silent: true }).catch((e) =>
      console.error("Visibility fetch error:", e)
    );
  }
});

function connect(room) {
  stopPolling();
  setStatus("connected", "Connected");
  startPolling(room);
}

function sendContent(content = null, type = "text") {
  // If content is an event object, ignore it and use pasteArea value
  if (content && typeof content === 'object' && content.isTrusted) {
    content = null;
  }
  
  const textContent = content || pasteArea.value.trim();
  if (!textContent) return;

  fallbackSend(textContent, type);
}

function fallbackSend(content, type = "text") {
  fetch(`/api/rooms/${encodeURIComponent(currentRoom)}/clips`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ content, type }),
  })
    .then((res) => {
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return res.json();
    })
    .then((data) => {
      renderHistory(data.clips || []);
      lastKnownClips = data.clips || [];
      if (type === "text") {
        pasteArea.value = "";
        updateCharCount();
      }
      showToast("Sent to room");
    })
    .catch((error) => {
      console.error("Fetch error:", error);
      showToast("Failed to send. Check connection.");
    });
}

function updateComposer() {
  const isText = selectedMode === "text";
  textComposer.classList.toggle("hidden", !isText);
  charCountLabel.classList.toggle("hidden", !isText);
  fileComposer.classList.toggle("hidden", isText);
  sendBtn.disabled = isUploading || (!isText && !selectedUploadFile);

  if (selectedMode === "image") {
    fileInput.accept = "image/*,.avif,.bmp,.heic,.heif,.ico,.jfif,.jpe,.jxl,.psd,.svg,.tif,.tiff";
    fileHelp.textContent = "Choose or drop an image up to 20 MB. Images are optimized before sharing.";
    dropZoneText.textContent = "Drop an image here";
  } else if (selectedMode === "zip") {
    fileInput.accept = ".zip,application/zip,application/x-zip-compressed";
    fileHelp.textContent = "ZIP files up to 5 GiB. Cloudflare R2 must be configured by the site owner.";
    dropZoneText.textContent = "Drop a ZIP file here";
  }

  if (!isText) {
    selectedUploadFile = null;
    pendingUpload = null;
    fileInput.value = "";
    selectedFile.classList.add("hidden");
    uploadProgress.classList.add("hidden");
  }
}

function setSelectedFile(file) {
  if (!file || !isAllowedFile(file, selectedMode)) return;

  selectedUploadFile = file;
  pendingUpload = null;
  selectedFileName.textContent = file.name;
  selectedFileSize.textContent = formatFileSize(file.size);
  selectedFile.classList.remove("hidden");
  uploadProgress.classList.add("hidden");
  sendBtn.disabled = false;
}

function isAllowedFile(file, mode) {
  if (mode === "image" && file.size > MAX_IMAGE_SIZE) {
    showToast("Image files must be 20 MB or smaller");
    return false;
  }

  if (file.size > MAX_FILE_SIZE) {
    showToast("File is larger than the 5 GiB limit");
    return false;
  }

  const extension = file.name.split(".").pop().toLowerCase();
  if (
    mode === "image" &&
    !file.type.toLowerCase().startsWith("image/") &&
    !IMAGE_EXTENSIONS.has(extension)
  ) {
    showToast("Choose an image file");
    return false;
  }

  if (mode === "zip" && !file.name.toLowerCase().endsWith(".zip")) {
    showToast("Choose a .zip file");
    return false;
  }

  return true;
}

function readImageAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error("Could not read this image file"));
    reader.readAsDataURL(file);
  });
}

async function imageFileToDataUrl(file) {
  let bitmap = null;
  let image = null;
  let objectUrl = null;
  try {
    try {
      bitmap = await createImageBitmap(file);
    } catch {
      objectUrl = URL.createObjectURL(file);
      image = new Image();
      image.src = objectUrl;
      try {
        await image.decode();
      } catch {
        const dataUrl = await readImageAsDataUrl(file);
        if (dataUrl.length <= MAX_IMAGE_DATA_URL_SIZE) return dataUrl;
        throw new Error("This image format cannot be optimized by this browser");
      }
    }

    const source = bitmap || image;
    const sourceWidth = bitmap ? bitmap.width : image.naturalWidth;
    const sourceHeight = bitmap ? bitmap.height : image.naturalHeight;
    let scale = Math.min(1, 2048 / Math.max(sourceWidth, sourceHeight));
    let width = Math.max(1, Math.round(sourceWidth * scale));
    let height = Math.max(1, Math.round(sourceHeight * scale));
    let quality = 0.86;
    const canvas = document.createElement("canvas");
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Image processing is unavailable in this browser");

    for (let attempt = 0; attempt < 14; attempt += 1) {
      canvas.width = width;
      canvas.height = height;
      context.clearRect(0, 0, width, height);
      context.drawImage(source, 0, 0, width, height);
      const dataUrl = canvas.toDataURL("image/webp", quality);
      if (dataUrl.length <= MAX_IMAGE_DATA_URL_SIZE) return dataUrl;

      if (quality > 0.56) {
        quality -= 0.1;
      } else {
        width = Math.max(1, Math.floor(width * 0.8));
        height = Math.max(1, Math.floor(height * 0.8));
        quality = 0.86;
      }
    }

    throw new Error("Image could not be reduced enough to share");
  } finally {
    bitmap?.close();
    if (objectUrl) URL.revokeObjectURL(objectUrl);
  }
}

async function publishFileToRoom(room, content, type) {
  const response = await fetch(`/api/rooms/${encodeURIComponent(room)}/clips`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ content, type }),
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    throw new Error(data?.error || `Could not share file (HTTP ${response.status})`);
  }
  if (!data) throw new Error("Server returned an invalid response while sharing the image");
  if (currentRoom === room) {
    renderHistory(data.clips || []);
    lastKnownClips = data.clips || [];
  }
}

async function downloadZip(clipId) {
  try {
    const response = await fetch(
      `/api/rooms/${encodeURIComponent(currentRoom)}/clips/${encodeURIComponent(clipId)}/download`
    );
    const data = await response.json().catch(() => null);
    if (!response.ok) {
      throw new Error(data?.error || `Could not download ZIP (HTTP ${response.status})`);
    }
    if (!data?.url) throw new Error("Server did not return a ZIP download link");
    window.location.assign(data.url);
  } catch (error) {
    console.error("ZIP download error:", error);
    showToast(error.message || "Could not download ZIP");
  }
}

function uploadPart(url, blob, onProgress) {
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open("PUT", url);
    request.upload.onprogress = (event) => {
      if (event.lengthComputable) onProgress(event.loaded);
    };
    request.onload = () => {
      if (request.status < 200 || request.status >= 300) {
        reject(new Error(`R2 rejected an upload part (HTTP ${request.status})`));
        return;
      }
      const etag = request.getResponseHeader("ETag");
      if (!etag) {
        reject(new Error("R2 CORS must expose the ETag response header"));
        return;
      }
      resolve(etag);
    };
    request.onerror = () => reject(new Error("Network error while uploading a ZIP part"));
    request.onabort = () => reject(new Error("ZIP part upload was cancelled"));
    request.send(blob);
  });
}

async function uploadZipToRoom(file, room) {
  let session = null;
  try {
    const initResponse = await fetch(
      `/api/rooms/${encodeURIComponent(room)}/uploads`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ fileName: file.name, fileSize: file.size }),
      }
    );
    const initData = await initResponse.json().catch(() => null);
    if (!initResponse.ok) {
      throw new Error(initData?.error || `Could not start ZIP upload (HTTP ${initResponse.status})`);
    }
    if (!initData?.uploadId || !initData?.objectKey || !initData?.partSize) {
      throw new Error("Server returned an invalid ZIP upload session");
    }
    session = { uploadId: initData.uploadId, objectKey: initData.objectKey };

    const partCount = Math.ceil(file.size / initData.partSize);
    const partsResponse = await fetch(
      `/api/rooms/${encodeURIComponent(room)}/uploads/${encodeURIComponent(session.uploadId)}/parts`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          objectKey: session.objectKey,
          fileSize: file.size,
          partNumbers: Array.from({ length: partCount }, (_, index) => index + 1),
        }),
      }
    );
    const partsData = await partsResponse.json().catch(() => null);
    if (!partsResponse.ok) {
      throw new Error(partsData?.error || `Could not prepare ZIP upload (HTTP ${partsResponse.status})`);
    }
    if (!Array.isArray(partsData?.parts) || partsData.parts.length !== partCount) {
      throw new Error("Server returned incomplete ZIP upload URLs");
    }

    const urls = new Map(partsData.parts.map((part) => [part.partNumber, part.url]));
    for (let partNumber = 1; partNumber <= partCount; partNumber += 1) {
      if (typeof urls.get(partNumber) !== "string") {
        throw new Error("Server returned an invalid ZIP upload URL");
      }
    }
    const completedParts = new Array(partCount);
    const progressByPart = new Array(partCount).fill(0);
    let nextPartIndex = 0;
    let workerFailed = false;
    const updateProgress = (partIndex, loaded) => {
      progressByPart[partIndex] = loaded;
      const uploaded = progressByPart.reduce((total, current) => total + current, 0);
      const percent = Math.floor((uploaded / file.size) * 100);
      progressBar.style.width = `${percent}%`;
      progressText.textContent = `Uploading ${percent}%`;
    };
    const uploadWorker = async () => {
      while (!workerFailed && nextPartIndex < partCount) {
        const partIndex = nextPartIndex;
        nextPartIndex += 1;
        const start = partIndex * initData.partSize;
        const end = Math.min(start + initData.partSize, file.size);
        try {
          const etag = await uploadPart(
            urls.get(partIndex + 1),
            file.slice(start, end),
            (loaded) => updateProgress(partIndex, loaded)
          );
          completedParts[partIndex] = { partNumber: partIndex + 1, etag };
          updateProgress(partIndex, end - start);
        } catch (error) {
          workerFailed = true;
          throw error;
        }
      }
    };

    const workerResults = await Promise.allSettled(
      Array.from({ length: Math.min(3, partCount) }, () => uploadWorker())
    );
    const failedWorker = workerResults.find((result) => result.status === "rejected");
    if (failedWorker) throw failedWorker.reason;

    const completeResponse = await fetch(
      `/api/rooms/${encodeURIComponent(room)}/uploads/${encodeURIComponent(session.uploadId)}/complete`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          objectKey: session.objectKey,
          fileName: file.name,
          fileSize: file.size,
          parts: completedParts,
        }),
      }
    );
    const completeData = await completeResponse.json().catch(() => null);
    if (!completeResponse.ok) {
      throw new Error(completeData?.error || `Could not finish ZIP upload (HTTP ${completeResponse.status})`);
    }
    if (!completeData?.clips) throw new Error("Server returned an invalid ZIP share response");
    if (currentRoom === room) {
      renderHistory(completeData.clips);
      lastKnownClips = completeData.clips;
    }
  } catch (error) {
    if (session) {
      try {
        await fetch(
          `/api/rooms/${encodeURIComponent(room)}/uploads/${encodeURIComponent(session.uploadId)}/abort`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ objectKey: session.objectKey }),
          }
        );
      } catch (abortError) {
        console.warn("Could not abort the incomplete ZIP upload:", abortError);
      }
    }
    throw error;
  }
}

async function sendFile(file, type) {
  if (!file || isUploading) return;
  if (!isAllowedFile(file, type)) return;
  isUploading = true;
  const room = currentRoom;
  const storageType = type === "zip" ? "file" : "image";
  if (
    !pendingUpload ||
    pendingUpload.file !== file ||
    pendingUpload.mode !== type ||
    pendingUpload.room !== room
  ) {
    pendingUpload = {
      file,
      mode: type,
      room,
      uploaded: false,
    };
  }
  const uploadState = pendingUpload;

  sendBtn.disabled = true;
  selectFileBtn.disabled = true;
  document.querySelectorAll('input[name="contentType"]').forEach((input) => {
    input.disabled = true;
  });
  uploadProgress.classList.remove("hidden");
  progressBar.style.width = "0%";
  progressText.textContent = type === "image" ? "Uploading image…" : "Preparing ZIP upload…";
  uploadProgress.classList.toggle("indeterminate", type === "image");

  try {
    if (type === "image" && uploadState.uploaded) {
      await publishFileToRoom(room, uploadState.content, storageType);
    } else if (type === "image") {
      uploadState.content = await imageFileToDataUrl(file);
      uploadState.uploaded = true;
      progressBar.style.width = "100%";
      await publishFileToRoom(room, uploadState.content, storageType);
    } else {
      await uploadZipToRoom(file, room);
    }

    showToast("File shared with the room");
    selectedUploadFile = null;
    pendingUpload = null;
    fileInput.value = "";
    selectedFile.classList.add("hidden");
    uploadProgress.classList.add("hidden");
    uploadProgress.classList.remove("indeterminate");
  } catch (error) {
    console.error("File upload error:", error);
    showToast(error.message || "Upload failed. Check storage setup and try again.");
  } finally {
    isUploading = false;
    document.querySelectorAll('input[name="contentType"]').forEach((input) => {
      input.disabled = false;
    });
    uploadProgress.classList.remove("indeterminate");
    sendBtn.disabled = selectedMode !== "text" && !selectedUploadFile;
    selectFileBtn.disabled = false;
  }
}

function updateCharCount() {
  charCount.textContent = `${pasteArea.value.length} chars`;
}

function switchRoom(room) {
  const sanitized = room.replace(/[^a-zA-Z0-9-_]/g, "").slice(0, 32) || "default";
  currentRoom = sanitized;
  roomInput.value = sanitized;
  setRoomInUrl(sanitized);
  stopPolling();
  fetchHistory(sanitized);
  connect(sanitized);
}

roomInput.value = currentRoom;
updateCharCount();
fetchHistory(currentRoom);
connect(currentRoom);

pasteArea.addEventListener("input", updateCharCount);

// Handle image paste
pasteArea.addEventListener("paste", async (e) => {
  if (selectedMode === "zip") return;
  const items = e.clipboardData?.items;
  if (!items) return;

  for (const item of items) {
    if (item.type.startsWith("image/")) {
      e.preventDefault();
      const file = item.getAsFile();
      if (file) {
        sendFile(file, "image");
      }
      break;
    }
  }
});

sendBtn.addEventListener("click", (e) => {
  e.preventDefault();
  if (selectedMode === "text") {
    sendContent();
  } else if (selectedUploadFile) {
    sendFile(selectedUploadFile, selectedMode);
  }
});

pasteArea.addEventListener("keydown", (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
    e.preventDefault();
    sendContent();
  }
});

shareBtn.addEventListener("click", async () => {
  const link = window.location.href;
  try {
    await navigator.clipboard.writeText(link);
    showToast("Room link copied");
  } catch {
    showToast(link);
  }
});

roomInput.addEventListener("change", () => switchRoom(roomInput.value.trim()));
roomInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter") {
    e.preventDefault();
    roomInput.blur();
    switchRoom(roomInput.value.trim());
  }
});

document.querySelectorAll('input[name="contentType"]').forEach((input) => {
  input.addEventListener("change", () => {
    selectedMode = input.value;
    document.querySelectorAll(".content-type-option").forEach((option) => {
      option.classList.toggle("selected", option.contains(input));
    });
    updateComposer();
  });
});

selectFileBtn.addEventListener("click", () => fileInput.click());
fileInput.addEventListener("change", () => setSelectedFile(fileInput.files[0]));
dropZone.addEventListener("dragover", (event) => {
  event.preventDefault();
  dropZone.classList.add("dragging");
});
dropZone.addEventListener("dragleave", () => dropZone.classList.remove("dragging"));
dropZone.addEventListener("drop", (event) => {
  event.preventDefault();
  dropZone.classList.remove("dragging");
  setSelectedFile(event.dataTransfer.files[0]);
});
dropZone.addEventListener("keydown", (event) => {
  if (event.key === "Enter" || event.key === " ") {
    event.preventDefault();
    fileInput.click();
  }
});

document.addEventListener("paste", (event) => {
  if (selectedMode !== "image") return;
  const image = Array.from(event.clipboardData?.items || [])
    .find((item) => item.type.startsWith("image/"))
    ?.getAsFile();
  if (!image) return;
  event.preventDefault();
  sendFile(image, "image");
});

deleteModalCancel.addEventListener("click", closeDeleteModal);
deleteModalConfirm.addEventListener("click", confirmDelete);
deleteModalBackdrop.addEventListener("click", (e) => {
  if (e.target === deleteModalBackdrop) {
    closeDeleteModal();
  }
});

updateComposer();
document.querySelector('.content-type-option input[value="text"]').dispatchEvent(new Event("change"));