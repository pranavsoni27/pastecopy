import express from "express";
import http from "http";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { WebSocketServer } from "ws";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const app = express();
const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: "/ws" });

const DATA_DIR = path.join(__dirname, "data");
const DATA_FILE = path.join(DATA_DIR, "clips.json");
const DIST_DIR = path.join(__dirname, "dist");
const MAX_HISTORY = 5;
const PORT = process.env.PORT || 3000;

app.use(express.json({ limit: "1mb" }));

function ensureDataFile() {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  if (!fs.existsSync(DATA_FILE)) {
    fs.writeFileSync(DATA_FILE, JSON.stringify({ rooms: {} }, null, 2));
  }
}

function readData() {
  ensureDataFile();
  try {
    return JSON.parse(fs.readFileSync(DATA_FILE, "utf8"));
  } catch {
    return { rooms: {} };
  }
}

function writeData(data) {
  ensureDataFile();
  fs.writeFileSync(DATA_FILE, JSON.stringify(data, null, 2));
}

function sanitizeRoomId(roomId) {
  return (
    String(roomId || "default")
      .trim()
      .slice(0, 32)
      .replace(/[^a-zA-Z0-9-_]/g, "") || "default"
  );
}

function getRoomClips(roomId) {
  const data = readData();
  const id = sanitizeRoomId(roomId);
  return data.rooms[id] || [];
}

function addClip(roomId, content) {
  const data = readData();
  const id = sanitizeRoomId(roomId);
  const clips = data.rooms[id] || [];

  const newClip = {
    id: Date.now().toString(36) + Math.random().toString(36).slice(2, 7),
    content: String(content).slice(0, 50000),
    createdAt: new Date().toISOString(),
  };

  const updated = [newClip, ...clips].slice(0, MAX_HISTORY);
  data.rooms[id] = updated;
  writeData(data);
  return updated;
}

function deleteClip(roomId, clipId) {
  const data = readData();
  const id = sanitizeRoomId(roomId);
  const clips = data.rooms[id] || [];

  const filtered = clips.filter((clip) => clip.id !== clipId);
  data.rooms[id] = filtered;
  writeData(data);
  return filtered;
}

function broadcast(roomId, clips) {
  const message = JSON.stringify({ type: "update", roomId, clips });
  wss.clients.forEach((client) => {
    if (client.readyState === 1 && client.roomId === roomId) {
      client.send(message);
    }
  });
}

wss.on("connection", (ws, req) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  ws.roomId = sanitizeRoomId(url.searchParams.get("room"));

  ws.send(
    JSON.stringify({
      type: "init",
      roomId: ws.roomId,
      clips: getRoomClips(ws.roomId),
    })
  );

  ws.on("message", (raw) => {
    try {
      const msg = JSON.parse(raw);
      if (msg.type === "paste" && msg.content?.trim()) {
        const clips = addClip(ws.roomId, msg.content.trim());
        broadcast(ws.roomId, clips);
      } else if (msg.type === "delete" && msg.clipId?.trim()) {
        const clips = deleteClip(ws.roomId, msg.clipId.trim());
        broadcast(ws.roomId, clips);
      }
    } catch {
      /* ignore malformed messages */
    }
  });
});

app.get("/api/rooms/:roomId/clips", (req, res) => {
  const roomId = sanitizeRoomId(req.params.roomId);
  res.json({ roomId, clips: getRoomClips(roomId) });
});

app.post("/api/rooms/:roomId/clips", (req, res) => {
  const roomId = sanitizeRoomId(req.params.roomId);
  const content = req.body?.content;

  if (!content || !String(content).trim()) {
    return res.status(400).json({ error: "Content is required" });
  }

  const clips = addClip(roomId, content.trim());
  broadcast(roomId, clips);
  res.json({ roomId, clips });
});

app.delete("/api/rooms/:roomId/clips/:clipId", (req, res) => {
  const roomId = sanitizeRoomId(req.params.roomId);
  const clipId = req.params.clipId;

  if (!clipId || !String(clipId).trim()) {
    return res.status(400).json({ error: "Clip ID is required" });
  }

  const clips = deleteClip(roomId, clipId.trim());
  broadcast(roomId, clips);
  res.json({ roomId, clips });
});

if (fs.existsSync(DIST_DIR)) {
  app.use(express.static(DIST_DIR));
  app.get("*", (req, res, next) => {
    if (req.path.startsWith("/api") || req.path.startsWith("/ws")) {
      return next();
    }
    res.sendFile(path.join(DIST_DIR, "index.html"));
  });
}

server.listen(PORT, () => {
  console.log(`API server running at http://localhost:${PORT}`);
  if (fs.existsSync(DIST_DIR)) {
    console.log(`Serving production build from /dist`);
  }
});
