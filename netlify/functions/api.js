const { createClient } = require('@supabase/supabase-js');
const { randomUUID } = require('crypto');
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
} = require('../../lib/b2-storage.cjs');

const supabaseUrl = process.env.SUPABASE_URL || 'https://hwpmiqmldjqjidjxivsa.supabase.co';
const supabaseKey = process.env.SUPABASE_ANON_KEY || 'sb_publishable_JEnZMZe8A7p7ZO_OlMA7Rw_znYrGWW_';

const supabase = createClient(supabaseUrl, supabaseKey);

function sanitizeRoomId(roomId) {
  return String(roomId || 'default')
    .trim()
    .slice(0, 32)
    .replace(/[^a-zA-Z0-9-_]/g, '') || 'default';
}

function getClipType(clip) {
  if (clip.type) return clip.type;
  if (String(clip.content).startsWith('data:image/')) return 'image';
  return parseStorageAsset(clip.content) ? 'file' : 'text';
}

function parseStorageAsset(content) {
  try {
    const asset = JSON.parse(content);
    if (
      asset &&
      ['b2', 'r2'].includes(asset.provider) &&
      typeof asset.objectKey === 'string' &&
      typeof asset.fileName === 'string' &&
      Number.isFinite(asset.size)
    ) {
      return asset;
    }
  } catch {
    return null;
  }
  return null;
}

async function cleanupR2Assets(clips) {
  for (const clip of clips || []) {
    const asset = parseStorageAsset(clip.content);
    if (!asset || !isValidObjectKey(clip.room_id, asset.objectKey)) continue;
    try {
      await deleteObject(asset.objectKey);
    } catch (error) {
      console.error('B2 object cleanup failed:', error);
    }
  }
}

function isMissingTypeColumn(error) {
  return error &&
    (error.code === '42703' ||
      error.code === 'PGRST204' ||
      /(?:column|schema cache).{0,80}\btype\b/i.test(error.message || ''));
}

async function getRoomClips(roomId) {
  const id = sanitizeRoomId(roomId);

  const now = new Date().toISOString();
  const { data: expiredClips, error: expiredLookupError } = await supabase
    .from('clips')
    .select('content,room_id')
    .lt('expires_at', now);
  if (!expiredLookupError) await cleanupR2Assets(expiredClips);
  await supabase.from('clips').delete().lt('expires_at', now);

  const { data, error } = await supabase
    .from('clips')
    .select('*')
    .eq('room_id', id)
    .order('created_at', { ascending: false })
    .limit(5);

  if (error) throw error;

  return data.map(clip => ({
    id: clip.id,
    content: clip.content,
    type: getClipType(clip),
    createdAt: clip.created_at,
    expiresAt: clip.expires_at || null
  }));
}

async function addClip(roomId, content, type = 'text') {
  const id = sanitizeRoomId(roomId);

  const now = new Date().toISOString();
  const { data: expiredClips, error: expiredLookupError } = await supabase
    .from('clips')
    .select('content,room_id')
    .lt('expires_at', now);
  if (!expiredLookupError) await cleanupR2Assets(expiredClips);
  await supabase.from('clips').delete().lt('expires_at', now);

  // Get current clips to check if we need to delete old ones
  const { data: existingClips } = await supabase
    .from('clips')
    .select('id,content,room_id')
    .eq('room_id', id)
    .order('created_at', { ascending: false })
    .limit(5);

  // If we have 5 or more clips, delete the oldest ones
  if (existingClips && existingClips.length >= 5) {
    const clipsToDelete = existingClips.slice(4);
    const idsToDelete = clipsToDelete.map(clip => clip.id);
    if (idsToDelete.length > 0) {
      await cleanupR2Assets(clipsToDelete);
      await supabase.from('clips').delete().in('id', idsToDelete);
    }
  }

  // Calculate expiration time (10 minutes from now)
  const expiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString();

  // Add new clip
  const insertData = {
    id: randomUUID(),
    room_id: id,
    content: type === 'text' ? content.trim() : content,
    created_at: new Date().toISOString(),
    expires_at: expiresAt
  };

  // Only include type if it's not text (to handle missing column gracefully)
  if (type !== 'text') {
    insertData.type = type;
  }

  let insertResult = await supabase
    .from('clips')
    .insert([insertData])
    .select()
    .single();

  if (insertResult.error && type !== 'text' && isMissingTypeColumn(insertResult.error)) {
    const legacyInsertData = { ...insertData };
    delete legacyInsertData.type;
    insertResult = await supabase
      .from('clips')
      .insert([legacyInsertData])
      .select()
      .single();
  }

  const { error } = insertResult;
  if (error) throw error;

  // Get updated clips list
  const { data: updatedClips } = await supabase
    .from('clips')
    .select('*')
    .eq('room_id', id)
    .order('created_at', { ascending: false })
    .limit(5);

  return updatedClips.map(clip => ({
    id: clip.id,
    content: clip.content,
    type: getClipType(clip),
    createdAt: clip.created_at,
    expiresAt: clip.expires_at || null
  }));
}

async function deleteClip(roomId, clipId) {
  const id = sanitizeRoomId(roomId);

  const { data: existingClips, error: lookupError } = await supabase
    .from('clips')
    .select('content')
    .eq('id', clipId)
    .eq('room_id', id)
    .limit(1);

  if (lookupError) throw lookupError;

  // Delete the clip
  const { error } = await supabase
    .from('clips')
    .delete()
    .eq('id', clipId)
    .eq('room_id', id);

  if (error) throw error;

  let cleanupWarning = null;
  const asset = existingClips && existingClips.length
    ? parseStorageAsset(existingClips[0].content)
    : null;
  if (asset) {
    if (isValidObjectKey(id, asset.objectKey)) {
      try {
        await deleteObject(asset.objectKey);
      } catch (cleanupError) {
        console.error('B2 object cleanup failed:', cleanupError);
        cleanupWarning = 'ZIP object cleanup failed';
      }
    }
  }

  // Get updated clips list
  const { data: updatedClips } = await supabase
    .from('clips')
    .select('*')
    .eq('room_id', id)
    .order('created_at', { ascending: false })
    .limit(5);

  return {
    clips: updatedClips ? updatedClips.map(clip => ({
      id: clip.id,
      content: clip.content,
      type: getClipType(clip),
      createdAt: clip.created_at,
      expiresAt: clip.expires_at || null
    })) : [],
    cleanupWarning
  };
}

function response(statusCode, body) {
  return {
    statusCode,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  };
}

function validUploadId(uploadId) {
  return typeof uploadId === 'string' && uploadId.length > 0 && uploadId.length <= 512;
}

async function handleR2Upload(event, roomId, pathParts) {
  const method = event.httpMethod;
  const id = sanitizeRoomId(roomId);
  const body = event.body ? JSON.parse(event.body) : {};

  if (pathParts.length === 1 && pathParts[0] === 'uploads' && method === 'POST') {
    const fileName = String(body.fileName || '');
    const fileSize = Number(body.fileSize);
    if (fileName.length > 255) {
      return response(400, { error: 'ZIP filename must be 255 characters or shorter' });
    }
    if (!fileName.toLowerCase().endsWith('.zip')) {
      return response(400, { error: 'Only ZIP files can be uploaded here' });
    }
    if (!Number.isSafeInteger(fileSize) || fileSize < 1 || fileSize > MAX_ZIP_SIZE) {
      return response(400, { error: 'ZIP files must be between 1 byte and 5 GiB' });
    }

    const objectKey = makeObjectKey(id);
    const uploadId = await createMultipartUpload(objectKey, fileName);
    return response(200, { uploadId, objectKey, partSize: PART_SIZE });
  }

  if (
    pathParts.length === 3 &&
    pathParts[0] === 'uploads' &&
    pathParts[2] === 'parts' &&
    method === 'POST'
  ) {
    const uploadId = pathParts[1];
    const { objectKey, partNumbers } = body;
    if (!validUploadId(uploadId) || !isValidObjectKey(id, objectKey)) {
      return response(400, { error: 'Invalid ZIP upload session' });
    }
    const fileSize = Number(body.fileSize);
    const expectedPartCount = Math.ceil(fileSize / PART_SIZE);
    if (
      !Number.isSafeInteger(fileSize) ||
      fileSize < 1 ||
      fileSize > MAX_ZIP_SIZE ||
      !Array.isArray(partNumbers) ||
      partNumbers.length !== expectedPartCount ||
      partNumbers.some((part, index) => part !== index + 1)
    ) {
      return response(400, { error: 'Invalid multipart upload parts' });
    }
    const parts = await signUploadParts(
      objectKey,
      uploadId,
      partNumbers.map((partNumber) => ({
        partNumber,
        size: Math.min(PART_SIZE, fileSize - (partNumber - 1) * PART_SIZE)
      }))
    );
    return response(200, { parts });
  }

  if (
    pathParts.length === 3 &&
    pathParts[0] === 'uploads' &&
    pathParts[2] === 'complete' &&
    method === 'POST'
  ) {
    const uploadId = pathParts[1];
    const { objectKey, fileName, fileSize, parts } = body;
    if (!validUploadId(uploadId) || !isValidObjectKey(id, objectKey)) {
      return response(400, { error: 'Invalid ZIP upload session' });
    }
    const expectedPartCount = Math.ceil(Number(fileSize) / PART_SIZE);
    if (
      !Number.isSafeInteger(Number(fileSize)) ||
      Number(fileSize) < 1 ||
      Number(fileSize) > MAX_ZIP_SIZE ||
      typeof fileName !== 'string' ||
      fileName.length > 255 ||
      !fileName.toLowerCase().endsWith('.zip') ||
      !Array.isArray(parts) ||
      parts.length !== expectedPartCount ||
      parts.some((part, index) =>
        !part ||
        part.partNumber !== index + 1 ||
        typeof part.etag !== 'string' ||
        part.etag.length > 128
      )
    ) {
      return response(400, { error: 'Invalid ZIP completion details' });
    }

    await completeMultipartUpload(objectKey, uploadId, parts);
    const storedSize = await getObjectSize(objectKey);
    if (storedSize !== Number(fileSize)) {
      await deleteObject(objectKey);
      return response(400, { error: 'Uploaded ZIP size did not match the selected file' });
    }
    const metadata = JSON.stringify({
      provider: 'b2',
      objectKey,
      fileName,
      size: Number(fileSize),
      contentType: 'application/zip'
    });

    try {
      const clips = await addClip(id, metadata, 'file');
      return response(200, { roomId: id, clips });
    } catch (error) {
      try {
        await deleteObject(objectKey);
      } catch (cleanupError) {
        console.error('Failed to clean up ZIP after clip insert failure:', cleanupError);
      }
      throw error;
    }
  }

  if (
    pathParts.length === 3 &&
    pathParts[0] === 'uploads' &&
    pathParts[2] === 'abort' &&
    method === 'POST'
  ) {
    const uploadId = pathParts[1];
    if (!validUploadId(uploadId) || !isValidObjectKey(id, body.objectKey)) {
      return response(400, { error: 'Invalid ZIP upload session' });
    }
    await abortMultipartUpload(body.objectKey, uploadId);
    return response(200, { aborted: true });
  }

  return response(404, { error: 'Not found' });
}

async function getR2Download(roomId, clipId) {
  const { data, error } = await supabase
    .from('clips')
    .select('content,expires_at')
    .eq('id', clipId)
    .eq('room_id', sanitizeRoomId(roomId))
    .limit(1);

  if (error) throw error;
  const clip = data && data[0];
  if (!clip) return response(404, { error: 'ZIP clip not found' });
  if (clip.expires_at && new Date(clip.expires_at).getTime() <= Date.now()) {
    return response(410, { error: 'This ZIP share has expired' });
  }

  const asset = parseStorageAsset(clip.content);
  if (!asset || !isValidObjectKey(roomId, asset.objectKey)) {
    return response(404, { error: 'ZIP file not found' });
  }

  const url = await createDownloadUrl(asset.objectKey, asset.fileName);
  return response(200, { url, fileName: asset.fileName });
}

exports.handler = async (event) => {
  const path = event.path;
  const method = event.httpMethod;

  try {
    // Parse path: /api/rooms/:roomId/clips or /api/rooms/:roomId/clips/:clipId
    const pathParts = path.split('/').filter(p => p);

    if (pathParts[0] !== 'api' || pathParts[1] !== 'rooms' || !pathParts[2]) {
      return { statusCode: 404, body: JSON.stringify({ error: 'Not found' }) };
    }

    const roomId = pathParts[2];
    const clipId = pathParts[4];
    if (pathParts[3] === 'uploads') {
      return await handleR2Upload(event, roomId, pathParts.slice(3));
    }

    if (pathParts[3] !== 'clips') {
      return response(404, { error: 'Not found' });
    }

    if (method === 'GET' && pathParts[5] === 'download' && clipId) {
      return await getR2Download(roomId, clipId);
    }

    if (method === 'GET') {
      const clips = await getRoomClips(roomId);
      return {
        statusCode: 200,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ roomId: sanitizeRoomId(roomId), clips })
      };
    }

    if (method === 'POST') {
      const body = JSON.parse(event.body);
      const content = body.content;
      const type = body.type || 'text';

      if (!['text', 'image', 'file'].includes(type)) {
        return { statusCode: 400, body: JSON.stringify({ error: 'Unsupported content type' }) };
      }

      if (!content || (type === 'text' && !content.trim())) {
        return { statusCode: 400, body: JSON.stringify({ error: 'Content is required' }) };
      }

      const clips = await addClip(roomId, content, type);
      return {
        statusCode: 200,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ roomId: sanitizeRoomId(roomId), clips })
      };
    }

    if (method === 'DELETE') {
      if (!clipId || !clipId.trim()) {
        return { statusCode: 400, body: JSON.stringify({ error: 'Clip ID is required' }) };
      }

      const result = await deleteClip(roomId, clipId.trim());
      return {
        statusCode: 200,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          roomId: sanitizeRoomId(roomId),
          clips: result.clips,
          cleanupWarning: result.cleanupWarning
        })
      };
    }

    return { statusCode: 405, body: JSON.stringify({ error: 'Method not allowed' }) };
  } catch (error) {
    console.error('API Error:', error);
    return {
      statusCode: error.code === 'B2_NOT_CONFIGURED' || /malformed access key id/i.test(error.message || '')
        ? 503
        : 500,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ error: getB2ErrorMessage(error) })
    };
  }
};
