import express from "express";
import http from "http";
import fs from "fs";
import path from "path";
import { randomUUID } from "crypto";
import { fileURLToPath } from "url";
import { createClient } from "@supabase/supabase-js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const app = express();
const server = http.createServer(app);

const DIST_DIR = path.join(__dirname, "dist");
const MAX_HISTORY = 5;
const PORT = process.env.PORT || 3000;

// Supabase configuration
const supabaseUrl = process.env.SUPABASE_URL || "https://hwpmiqmldjqjidjxivsa.supabase.co";
const supabaseKey =
  process.env.SUPABASE_ANON_KEY || "sb_publishable_JEnZMZe8A7p7ZO_OlMA7Rw_znYrGWW_";
const supabase = createClient(supabaseUrl, supabaseKey);

app.use(express.json({ limit: "10mb" }));

function sanitizeRoomId(roomId) {
  return (
    String(roomId || "default")
      .trim()
      .slice(0, 32)
      .replace(/[^a-zA-Z0-9-_]/g, "") || "default"
  );
}

function getClipType(clip) {
  return clip.type || (String(clip.content).startsWith("data:image/") ? "image" : "text");
}

function isMissingTypeColumn(error) {
  return (
    error &&
    (error.code === "42703" ||
      error.code === "PGRST204" ||
      /(?:column|schema cache).{0,80}\btype\b/i.test(error.message || ""))
  );
}

async function getRoomClips(roomId) {
  const id = sanitizeRoomId(roomId);

  // Clean up expired clips
  const now = new Date().toISOString();
  await supabase.from("clips").delete().lt("expires_at", now);

  const { data, error } = await supabase
    .from("clips")
    .select("*")
    .eq("room_id", id)
    .order("created_at", { ascending: false })
    .limit(5);

  if (error) throw error;

  return data.map((clip) => ({
    id: clip.id,
    content: clip.content,
    type: getClipType(clip),
    createdAt: clip.created_at,
    expiresAt: clip.expires_at,
  }));
}

async function addClip(roomId, content, type = "text") {
  const id = sanitizeRoomId(roomId);

  // Clean up expired clips
  const now = new Date().toISOString();
  await supabase.from("clips").delete().lt("expires_at", now);

  // Get current clips to check if we need to delete old ones
  const { data: existingClips } = await supabase
    .from("clips")
    .select("id")
    .eq("room_id", id)
    .order("created_at", { ascending: false })
    .limit(5);

  // If we have 5 or more clips, delete the oldest ones
  if (existingClips && existingClips.length >= 5) {
    const idsToDelete = existingClips.slice(4).map((clip) => clip.id);
    if (idsToDelete.length > 0) {
      await supabase.from("clips").delete().in("id", idsToDelete);
    }
  }

  // Calculate expiration time (10 minutes from now)
  const expiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString();

  // Add new clip
  const insertData = {
    id: randomUUID(),
    room_id: id,
    content: type === "text" ? content.trim() : content,
    created_at: new Date().toISOString(),
    expires_at: expiresAt,
  };

  // Only include type if it's not text (to handle missing column gracefully)
  if (type !== "text") {
    insertData.type = type;
  }

  let insertResult = await supabase
    .from("clips")
    .insert([insertData])
    .select()
    .single();

  if (insertResult.error && type !== "text" && isMissingTypeColumn(insertResult.error)) {
    const legacyInsertData = { ...insertData };
    delete legacyInsertData.type;
    insertResult = await supabase
      .from("clips")
      .insert([legacyInsertData])
      .select()
      .single();
  }

  const { error } = insertResult;
  if (error) throw error;

  // Get updated clips list
  const { data: updatedClips } = await supabase
    .from("clips")
    .select("*")
    .eq("room_id", id)
    .order("created_at", { ascending: false })
    .limit(5);

  return updatedClips.map((clip) => ({
    id: clip.id,
    content: clip.content,
    type: getClipType(clip),
    createdAt: clip.created_at,
    expiresAt: clip.expires_at,
  }));
}

async function deleteClip(roomId, clipId) {
  const id = sanitizeRoomId(roomId);

  // Delete the clip
  const { error } = await supabase
    .from("clips")
    .delete()
    .eq("id", clipId)
    .eq("room_id", id);

  if (error) throw error;

  // Get updated clips list
  const { data: updatedClips } = await supabase
    .from("clips")
    .select("*")
    .eq("room_id", id)
    .order("created_at", { ascending: false })
    .limit(5);

  return updatedClips
    ? updatedClips.map((clip) => ({
        id: clip.id,
        content: clip.content,
        type: getClipType(clip),
        createdAt: clip.created_at,
        expiresAt: clip.expires_at,
      }))
    : [];
}

app.get("/api/rooms/:roomId/clips", async (req, res) => {
  try {
    const roomId = sanitizeRoomId(req.params.roomId);
    const clips = await getRoomClips(roomId);
    res.json({ roomId, clips });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

app.post("/api/rooms/:roomId/clips", async (req, res) => {
  try {
    const roomId = sanitizeRoomId(req.params.roomId);
    const content = req.body?.content;
    const type = req.body?.type || "text";

    if (!["text", "image", "file"].includes(type)) {
      return res.status(400).json({ error: "Unsupported content type" });
    }

    if (!content || (type === "text" && !String(content).trim())) {
      return res.status(400).json({ error: "Content is required" });
    }

    const clips = await addClip(roomId, content, type);
    res.json({ roomId, clips });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

app.delete("/api/rooms/:roomId/clips/:clipId", async (req, res) => {
  try {
    const roomId = sanitizeRoomId(req.params.roomId);
    const clipId = req.params.clipId;

    if (!clipId || !String(clipId).trim()) {
      return res.status(400).json({ error: "Clip ID is required" });
    }

    const clips = await deleteClip(roomId, clipId.trim());
    res.json({ roomId, clips });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

if (fs.existsSync(DIST_DIR)) {
  app.use(express.static(DIST_DIR));
  app.get("*", (req, res, next) => {
    if (req.path.startsWith("/api")) {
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
