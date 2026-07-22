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

let ws = null;
let reconnectTimer = null;
let pollTimer = null;
let currentRoom = getRoomFromUrl();
let lastKnownClips = [];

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
          <p class="clip-content">${escapeHtml(clip.content)}</p>
          <div class="clip-meta">${formatTime(clip.createdAt)}</div>
        </div>
        <div class="history-actions">
          <button type="button" class="btn btn-ghost copy-btn" data-content="${escapeAttr(clip.content)}">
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
    btn.addEventListener("click", () => copyText(btn.dataset.content));
  });

  historyList.querySelectorAll(".delete-btn").forEach((btn) => {
    btn.addEventListener("click", () => openDeleteModal(btn.dataset.clipId, btn.dataset.clipContent));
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
    const previousContent = itemElement ? itemElement.innerHTML : null;

    if (itemElement) {
      itemElement.style.opacity = "0";
      itemElement.style.transform = "translateX(-20px)";
      itemElement.style.transition = "opacity 0.25s ease, transform 0.25s ease";
    }

    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: "delete", clipId: pendingDeleteClipId }));
    } else {
      const res = await fetch(
        `/api/rooms/${encodeURIComponent(currentRoom)}/clips/${encodeURIComponent(pendingDeleteClipId)}`,
        { method: "DELETE" }
      );
      if (!res.ok) throw new Error("Failed to delete");
      const data = await res.json();
      renderHistory(data.clips || []);
    }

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

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    showToast("Copied to clipboard");
  } catch {
    const ta = document.createElement("textarea");
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    document.execCommand("copy");
    document.body.removeChild(ta);
    showToast("Copied to clipboard");
  }
}

async function fetchHistory(room) {
  const res = await fetch(`/api/rooms/${encodeURIComponent(room)}/clips`);
  const data = await res.json();
  renderHistory(data.clips || []);
  lastKnownClips = data.clips || [];
  return data.clips || [];
}

function startPolling(room) {
  stopPolling();
  pollTimer = setInterval(async () => {
    try {
      const clips = await fetchHistory(room);
      // Only re-render if clips changed
      if (JSON.stringify(clips) !== JSON.stringify(lastKnownClips)) {
        renderHistory(clips);
      }
    } catch (e) {
      console.error("Polling error:", e);
    }
  }, 2000); // Poll every 2 seconds
}

function stopPolling() {
  if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
}

function connect(room) {
  if (ws) {
    ws.close();
    ws = null;
  }
  stopPolling();

  setStatus("", "Connecting…");

  const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
  ws = new WebSocket(
    `${protocol}//${window.location.host}/ws?room=${encodeURIComponent(room)}`
  );

  // Set a timeout to fall back to polling if WebSocket doesn't connect quickly
  const wsTimeout = setTimeout(() => {
    if (ws && ws.readyState !== WebSocket.OPEN) {
      console.log("WebSocket connection timeout, falling back to polling");
      ws.close();
      clearTimeout(reconnectTimer);
      setStatus("connected", "Polling sync");
      startPolling(room);
    }
  }, 3000); // 3 second timeout

  ws.onopen = () => {
    clearTimeout(wsTimeout);
    setStatus("connected", "Live sync on");
    clearTimeout(reconnectTimer);
  };

  ws.onmessage = (event) => {
    try {
      const msg = JSON.parse(event.data);
      if (msg.type === "init" || msg.type === "update") {
        renderHistory(msg.clips || []);
        lastKnownClips = msg.clips || [];
      }
    } catch {
      /* ignore */
    }
  };

  ws.onclose = () => {
    clearTimeout(wsTimeout);
    setStatus("disconnected", "Reconnecting…");
    reconnectTimer = setTimeout(() => connect(currentRoom), 2000);
  };

  ws.onerror = () => {
    clearTimeout(wsTimeout);
    console.log("WebSocket failed, falling back to polling");
    ws.close();
    // Fall back to polling after WebSocket fails
    clearTimeout(reconnectTimer);
    setStatus("connected", "Polling sync");
    startPolling(room);
  };
}

function sendContent() {
  const content = pasteArea.value.trim();
  if (!content) return;

  if (ws && ws.readyState === WebSocket.OPEN) {
    try {
      ws.send(JSON.stringify({ type: "paste", content }));
      pasteArea.value = "";
      updateCharCount();
      showToast("Sent to room");
    } catch (e) {
      console.error("WebSocket send error:", e);
      showToast("Failed to send via WebSocket, trying fallback...");
      fallbackSend(content);
    }
    return;
  }

  fallbackSend(content);
}

function fallbackSend(content) {
  fetch(`/api/rooms/${encodeURIComponent(currentRoom)}/clips`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ content }),
  })
    .then((res) => {
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return res.json();
    })
    .then((data) => {
      renderHistory(data.clips || []);
      pasteArea.value = "";
      updateCharCount();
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

sendBtn.addEventListener("click", sendContent);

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
