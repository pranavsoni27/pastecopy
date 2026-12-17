import "./style.css";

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

let pendingDeleteClipId = null;
let deleteTriggerButton = null;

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

function renderHistory(clips) {
  timerIntervals.forEach((interval) => clearInterval(interval));
  timerIntervals.clear();

  if (!clips.length) {
    historyList.innerHTML =
      '<li class="empty-state">No clipboard history yet — paste something to get started.</li>';
    return;
  }

  historyList.innerHTML = clips
    .map(
      (clip, index) => `
      <li class="history-item" style="animation-delay: ${index * 40}ms" data-clip-id="${escapeAttr(clip.id)}">
        <div>
          ${clip.type === 'image' 
            ? `<img src="${escapeAttr(clip.content)}" alt="Clipboard image" class="clip-image" />`
            : `<p class="clip-content">${escapeHtml(clip.content)}</p>`
          }
          <div class="clip-meta">
            <span>${formatTime(clip.createdAt)}</span>
            <span class="timer" data-expires-at="${clip.expiresAt}" data-clip-id="${escapeAttr(clip.id)}">Loading...</span>
          </div>
        </div>
        <div class="history-actions">
          <button type="button" class="btn btn-ghost copy-btn" data-content="${escapeAttr(clip.content)}" data-type="${clip.type || 'text'}">
            Copy
          </button>
          <button type="button" class="btn btn-ghost delete-btn" data-clip-id="${escapeAttr(clip.id)}" data-clip-content="${escapeAttr(clip.content)}" aria-label="Delete item">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <polyline points="3 6 5 6 21 6"></polyline>
              <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path>
            </svg>
          </button>
        </div>
      </li>
    `
    )
    .join("");

  historyList.querySelectorAll(".copy-btn").forEach((btn) => {
    btn.addEventListener("click", () => copyText(btn.dataset.content, btn.dataset.type));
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

    const res = await fetch(
      `/api/rooms/${encodeURIComponent(currentRoom)}/clips/${encodeURIComponent(pendingDeleteClipId)}`,
      { method: "DELETE" }
    );
    if (!res.ok) throw new Error("Failed to delete");
    const data = await res.json();
    renderHistory(data.clips || []);
    lastKnownClips = data.clips || [];

    closeDeleteModal();
    showToast("Item deleted");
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
      // For images, we need to fetch the blob and copy it
      const response = await fetch(text);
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
  const items = e.clipboardData?.items;
  if (!items) return;

  for (const item of items) {
    if (item.type.startsWith("image/")) {
      e.preventDefault();
      const file = item.getAsFile();
      if (file) {
        const reader = new FileReader();
        reader.onload = (event) => {
          const base64 = event.target.result;
          sendContent(base64, "image");
        };
        reader.readAsDataURL(file);
      }
      break;
    }
  }
});

sendBtn.addEventListener("click", (e) => {
  e.preventDefault();
  sendContent();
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

deleteModalCancel.addEventListener("click", closeDeleteModal);
deleteModalConfirm.addEventListener("click", confirmDelete);
deleteModalBackdrop.addEventListener("click", (e) => {
  if (e.target === deleteModalBackdrop) {
    closeDeleteModal();
  }
});