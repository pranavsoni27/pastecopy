import express from "express";
import http from "http";
import fs from "fs";
import path from "path";
import { createRequire } from "module";
import { randomUUID } from "crypto";
import { fileURLToPath } from "url";
import { createClient } from "@supabase/supabase-js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const {
  MAX_ZIP_SIZE,
  PART_SIZE,
  abortMultipartUpload,
  completeMultipartUpload,
  createDownloadUrl,
  createMultipartUpload,
  deleteObject,
  getB2ErrorMessage,
  getObjectSize,
  isValidObjectKey,
  makeObjectKey,
  signUploadParts,
} = require("./lib/b2-storage.cjs");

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
  if (clip.type) return clip.type;
  if (String(clip.content).startsWith("data:image/")) return "image";
  return parseStorageAsset(clip.content) ? "file" : "text";
}

function parseStorageAsset(content) {
  try {
    const asset = JSON.parse(content);
    if (
      asset &&
      ["b2", "r2"].includes(asset.provider) &&
      typeof asset.objectKey === "string" &&
      typeof asset.fileName === "string" &&
      Number.isFinite(asset.size)
    ) {
      return asset;
    }
  } catch {
    return null;
  }
  return null;
}

function isMissingTypeColumn(error) {
  return (
    error &&
    (error.code === "42703" ||
      error.code === "PGRST204" ||
      /(?:column|schema cache).{0,80}\btype\b/i.test(error.message || ""))
  );
}

function getApiErrorStatus(error) {
  return error &&
    (error.code === "B2_NOT_CONFIGURED" || /malformed access key id/i.test(error.message || ""))
    ? 503
    : 500;
}

async function cleanupR2Assets(clips) {
  for (const clip of clips || []) {
    const asset = parseStorageAsset(clip.content);
    if (!asset || !isValidObjectKey(clip.room_id, asset.objectKey)) continue;
    try {
      await deleteObject(asset.objectKey);
    } catch (error) {
      console.error("B2 object cleanup failed:", error);
    }
  }
}

async function getRoomClips(roomId) {
  const id = sanitizeRoomId(roomId);

  // Clean up expired clips
  const now = new Date().toISOString();
  const { data: expiredClips, error: expiredLookupError } = await supabase
    .from("clips")
    .select("content,room_id")
    .lt("expires_at", now);
  if (!expiredLookupError) await cleanupR2Assets(expiredClips);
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
  const { data: expiredClips, error: expiredLookupError } = await supabase
    .from("clips")
    .select("content,room_id")
    .lt("expires_at", now);
  if (!expiredLookupError) await cleanupR2Assets(expiredClips);
  await supabase.from("clips").delete().lt("expires_at", now);

  // Get current clips to check if we need to delete old ones
  const { data: existingClips } = await supabase
    .from("clips")
    .select("id,content,room_id")
    .eq("room_id", id)
    .order("created_at", { ascending: false })
    .limit(5);

  // If we have 5 or more clips, delete the oldest ones
  if (existingClips && existingClips.length >= 5) {
    const clipsToDelete = existingClips.slice(4);
    const idsToDelete = clipsToDelete.map((clip) => clip.id);
    if (idsToDelete.length > 0) {
      await cleanupR2Assets(clipsToDelete);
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

  const { data: existingClips, error: lookupError } = await supabase
    .from("clips")
    .select("content")
    .eq("id", clipId)
    .eq("room_id", id)
    .limit(1);
  if (lookupError) throw lookupError;

  // Delete the clip
  const { error } = await supabase
    .from("clips")
    .delete()
    .eq("id", clipId)
    .eq("room_id", id);

  if (error) throw error;

  const asset = existingClips && existingClips.length
    ? parseStorageAsset(existingClips[0].content)
    : null;
  let cleanupWarning = null;
  if (asset && isValidObjectKey(id, asset.objectKey)) {
    try {
      await deleteObject(asset.objectKey);
    } catch (cleanupError) {
      console.error("B2 object cleanup failed:", cleanupError);
      cleanupWarning = "ZIP object cleanup failed";
    }
  }

  // Get updated clips list
  const { data: updatedClips } = await supabase
    .from("clips")
    .select("*")
    .eq("room_id", id)
    .order("created_at", { ascending: false })
    .limit(5);

  return {
    clips: updatedClips
      ? updatedClips.map((clip) => ({
        id: clip.id,
        content: clip.content,
        type: getClipType(clip),
        createdAt: clip.created_at,
        expiresAt: clip.expires_at,
      }))
      : [],
    cleanupWarning,
  };
}

app.get("/api/rooms/:roomId/clips", async (req, res) => {
  try {
    const roomId = sanitizeRoomId(req.params.roomId);
    const clips = await getRoomClips(roomId);
    res.json({ roomId, clips });
  } catch (error) {
    res.status(getApiErrorStatus(error)).json({ error: getB2ErrorMessage(error) });
  }
});

app.post("/api/rooms/:roomId/uploads", async (req, res) => {
  try {
    const roomId = sanitizeRoomId(req.params.roomId);
    const fileName = String(req.body?.fileName || "");
    const fileSize = Number(req.body?.fileSize);

    if (fileName.length > 255) {
      return res.status(400).json({ error: "ZIP filename must be 255 characters or shorter" });
    }
    if (!fileName.toLowerCase().endsWith(".zip")) {
      return res.status(400).json({ error: "Only ZIP files can be uploaded here" });
    }
    if (!Number.isSafeInteger(fileSize) || fileSize < 1 || fileSize > MAX_ZIP_SIZE) {
      return res.status(400).json({ error: "ZIP files must be between 1 byte and 5 GiB" });
    }

    const objectKey = makeObjectKey(roomId);
    const uploadId = await createMultipartUpload(objectKey, fileName);
    res.json({ uploadId, objectKey, partSize: PART_SIZE });
  } catch (error) {
    res.status(getApiErrorStatus(error)).json({ error: getB2ErrorMessage(error) });
  }
});

app.post("/api/rooms/:roomId/uploads/:uploadId/parts", async (req, res) => {
  try {
    const roomId = sanitizeRoomId(req.params.roomId);
    const { objectKey, partNumbers, fileSize } = req.body || {};
    if (
      !req.params.uploadId ||
      req.params.uploadId.length > 512 ||
      !isValidObjectKey(roomId, objectKey)
    ) {
      return res.status(400).json({ error: "Invalid ZIP upload session" });
    }
    const numericFileSize = Number(fileSize);
    const expectedPartCount = Math.ceil(numericFileSize / PART_SIZE);
    if (
      !Number.isSafeInteger(numericFileSize) ||
      numericFileSize < 1 ||
      numericFileSize > MAX_ZIP_SIZE ||
      !Array.isArray(partNumbers) ||
      partNumbers.length !== expectedPartCount ||
      partNumbers.some((part, index) => part !== index + 1)
    ) {
      return res.status(400).json({ error: "Invalid multipart upload parts" });
    }

    const parts = partNumbers.map((partNumber) => ({
      partNumber,
      size: Math.min(PART_SIZE, numericFileSize - (partNumber - 1) * PART_SIZE),
    }));
    res.json({ parts: await signUploadParts(objectKey, req.params.uploadId, parts) });
  } catch (error) {
    res.status(getApiErrorStatus(error)).json({ error: getB2ErrorMessage(error) });
  }
});

app.post("/api/rooms/:roomId/uploads/:uploadId/complete", async (req, res) => {
  const { objectKey, fileName, fileSize, parts } = req.body || {};
  const numericFileSize = Number(fileSize);
  const expectedPartCount = Math.ceil(numericFileSize / PART_SIZE);
  if (
    !req.params.uploadId ||
    req.params.uploadId.length > 512 ||
    !isValidObjectKey(sanitizeRoomId(req.params.roomId), objectKey)
  ) {
    return res.status(400).json({ error: "Invalid ZIP upload session" });
  }
  if (
    !Number.isSafeInteger(numericFileSize) ||
    numericFileSize < 1 ||
    numericFileSize > MAX_ZIP_SIZE ||
    typeof fileName !== "string" ||
    fileName.length > 255 ||
    !fileName.toLowerCase().endsWith(".zip") ||
    !Array.isArray(parts) ||
    parts.length !== expectedPartCount ||
    parts.some((part, index) =>
      !part ||
      part.partNumber !== index + 1 ||
      typeof part.etag !== "string" ||
      part.etag.length > 128
    )
  ) {
    return res.status(400).json({ error: "Invalid ZIP completion details" });
  }

  try {
    await completeMultipartUpload(objectKey, req.params.uploadId, parts);
    const storedSize = await getObjectSize(objectKey);
    if (storedSize !== numericFileSize) {
      await deleteObject(objectKey);
      return res.status(400).json({ error: "Uploaded ZIP size did not match the selected file" });
    }
    const metadata = JSON.stringify({
      provider: "b2",
      objectKey,
      fileName,
      size: numericFileSize,
      contentType: "application/zip",
    });

    try {
      const clips = await addClip(req.params.roomId, metadata, "file");
      res.json({ roomId: sanitizeRoomId(req.params.roomId), clips });
    } catch (error) {
      try {
        await deleteObject(objectKey);
      } catch (cleanupError) {
        console.error("Failed to clean up ZIP after clip insert failure:", cleanupError);
      }
      throw error;
    }
  } catch (error) {
    res.status(getApiErrorStatus(error)).json({ error: getB2ErrorMessage(error) });
  }
});

app.post("/api/rooms/:roomId/uploads/:uploadId/abort", async (req, res) => {
  try {
    const roomId = sanitizeRoomId(req.params.roomId);
    const objectKey = req.body?.objectKey;
    if (
      !req.params.uploadId ||
      req.params.uploadId.length > 512 ||
      !isValidObjectKey(roomId, objectKey)
    ) {
      return res.status(400).json({ error: "Invalid ZIP upload session" });
    }

    await abortMultipartUpload(objectKey, req.params.uploadId);
    res.json({ aborted: true });
  } catch (error) {
    res.status(getApiErrorStatus(error)).json({ error: getB2ErrorMessage(error) });
  }
});

app.get("/api/rooms/:roomId/clips/:clipId/download", async (req, res) => {
  try {
    const { data, error } = await supabase
      .from("clips")
      .select("content,expires_at")
      .eq("id", req.params.clipId)
      .eq("room_id", sanitizeRoomId(req.params.roomId))
      .limit(1);
    if (error) throw error;

    const clip = data && data[0];
    if (!clip) return res.status(404).json({ error: "ZIP clip not found" });
    if (clip.expires_at && new Date(clip.expires_at).getTime() <= Date.now()) {
      return res.status(410).json({ error: "This ZIP share has expired" });
    }

    const asset = parseStorageAsset(clip.content);
    if (!asset || !isValidObjectKey(req.params.roomId, asset.objectKey)) {
      return res.status(404).json({ error: "ZIP file not found" });
    }

    res.json({
      url: await createDownloadUrl(asset.objectKey, asset.fileName),
      fileName: asset.fileName,
    });
  } catch (error) {
    res.status(getApiErrorStatus(error)).json({ error: getB2ErrorMessage(error) });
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
    res.status(getApiErrorStatus(error)).json({ error: getB2ErrorMessage(error) });
  }
});

app.delete("/api/rooms/:roomId/clips/:clipId", async (req, res) => {
  try {
    const roomId = sanitizeRoomId(req.params.roomId);
    const clipId = req.params.clipId;

    if (!clipId || !String(clipId).trim()) {
      return res.status(400).json({ error: "Clip ID is required" });
    }

    const result = await deleteClip(roomId, clipId.trim());
    res.json({ roomId, clips: result.clips, cleanupWarning: result.cleanupWarning });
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
