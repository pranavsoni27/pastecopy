const { createClient } = require('@supabase/supabase-js');
const { randomUUID } = require('crypto');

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
  return clip.type || (String(clip.content).startsWith('data:image/') ? 'image' : 'text');
}

function isMissingTypeColumn(error) {
  return error &&
    (error.code === '42703' ||
      error.code === 'PGRST204' ||
      /(?:column|schema cache).{0,80}\btype\b/i.test(error.message || ''));
}

async function getRoomClips(roomId) {
  const id = sanitizeRoomId(roomId);

  try {
    // Try to clean up expired clips (may fail if column doesn't exist)
    const now = new Date().toISOString();
    await supabase.from('clips').delete().lt('expires_at', now);
  } catch (e) {
    // Ignore cleanup errors (column might not exist yet)
    console.log('Cleanup skipped:', e.message);
  }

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

  try {
    // Try to clean up expired clips
    const now = new Date().toISOString();
    await supabase.from('clips').delete().lt('expires_at', now);
  } catch (e) {
    console.log('Cleanup skipped:', e.message);
  }

  // Get current clips to check if we need to delete old ones
  const { data: existingClips } = await supabase
    .from('clips')
    .select('id')
    .eq('room_id', id)
    .order('created_at', { ascending: false })
    .limit(5);

  // If we have 5 or more clips, delete the oldest ones
  if (existingClips && existingClips.length >= 5) {
    const idsToDelete = existingClips.slice(4).map(clip => clip.id);
    if (idsToDelete.length > 0) {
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

  // Delete the clip
  const { error } = await supabase
    .from('clips')
    .delete()
    .eq('id', clipId)
    .eq('room_id', id);

  if (error) throw error;

  // Get updated clips list
  const { data: updatedClips } = await supabase
    .from('clips')
    .select('*')
    .eq('room_id', id)
    .order('created_at', { ascending: false })
    .limit(5);

  return updatedClips ? updatedClips.map(clip => ({
    id: clip.id,
    content: clip.content,
    type: getClipType(clip),
    createdAt: clip.created_at,
    expiresAt: clip.expires_at || null
  })) : [];
}

exports.handler = async (event) => {
  const path = event.path;
  const method = event.httpMethod;

  try {
    // Parse path: /api/rooms/:roomId/clips or /api/rooms/:roomId/clips/:clipId
    const pathParts = path.split('/').filter(p => p);

    if (pathParts[0] !== 'api' || pathParts[1] !== 'rooms' || pathParts[3] !== 'clips') {
      return { statusCode: 404, body: JSON.stringify({ error: 'Not found' }) };
    }

    const roomId = pathParts[2];
    const clipId = pathParts[4];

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

      const clips = await deleteClip(roomId, clipId.trim());
      return {
        statusCode: 200,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ roomId: sanitizeRoomId(roomId), clips })
      };
    }

    return { statusCode: 405, body: JSON.stringify({ error: 'Method not allowed' }) };
  } catch (error) {
    console.error('API Error:', error);
    return { statusCode: 500, body: JSON.stringify({ error: error.message, details: error.stack }) };
  }
};
