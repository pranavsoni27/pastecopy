const { createClient } = require('@supabase/supabase-js');

const supabaseUrl = process.env.SUPABASE_URL || 'https://hwpmiqmldjqjidjxivsa.supabase.co';
const supabaseKey = process.env.SUPABASE_ANON_KEY || 'sb_publishable_JEnZMZe8A7p7ZO_OlMA7Rw_znYrGWW_';

function getClipType(clip) {
  return clip.type || (String(clip.content).startsWith('data:image/') ? 'image' : 'text');
}

exports.handler = async (event) => {
  if (event.httpMethod !== 'DELETE') {
    return { statusCode: 405, body: JSON.stringify({ error: 'Method not allowed' }) };
  }

  const supabase = createClient(supabaseUrl, supabaseKey);

  try {
    const { roomId, clipId } = event.pathParameters;

    if (!clipId || !clipId.trim()) {
      return { statusCode: 400, body: JSON.stringify({ error: 'Clip ID is required' }) };
    }

    const sanitizedRoomId = roomId.replace(/[^a-zA-Z0-9-_]/g, '').slice(0, 32) || 'default';

    // Delete the clip
    const { error } = await supabase
      .from('clips')
      .delete()
      .eq('id', clipId)
      .eq('room_id', sanitizedRoomId);

    if (error) throw error;

    // Get updated clips list
    const { data: updatedClips } = await supabase
      .from('clips')
      .select('*')
      .eq('room_id', sanitizedRoomId)
      .order('created_at', { ascending: false })
      .limit(5);

    const clips = updatedClips ? updatedClips.map(clip => ({
      id: clip.id,
      content: clip.content,
      type: getClipType(clip),
      createdAt: clip.created_at,
      expiresAt: clip.expires_at
    })) : [];

    return {
      statusCode: 200,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ roomId: sanitizedRoomId, clips })
    };
  } catch (error) {
    return { statusCode: 500, body: JSON.stringify({ error: error.message }) };
  }
};
