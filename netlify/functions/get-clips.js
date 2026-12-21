const { createClient } = require('@supabase/supabase-js');

const supabaseUrl = process.env.SUPABASE_URL || 'https://hwpmiqmldjqjidjxivsa.supabase.co';
const supabaseKey = process.env.SUPABASE_ANON_KEY || 'sb_publishable_JEnZMZe8A7p7ZO_OlMA7Rw_znYrGWW_';

function getClipType(clip) {
  return clip.type || (String(clip.content).startsWith('data:image/') ? 'image' : 'text');
}

exports.handler = async (event) => {
  const supabase = createClient(supabaseUrl, supabaseKey);

  try {
    const roomId = event.pathParameters.roomId;
    const sanitizedRoomId = roomId.replace(/[^a-zA-Z0-9-_]/g, '').slice(0, 32) || 'default';

    // First, clean up expired clips
    const now = new Date().toISOString();
    await supabase
      .from('clips')
      .delete()
      .lt('expires_at', now);

    const { data, error } = await supabase
      .from('clips')
      .select('*')
      .eq('room_id', sanitizedRoomId)
      .order('created_at', { ascending: false })
      .limit(5);

    if (error) throw error;

    const clips = data.map(clip => ({
      id: clip.id,
      content: clip.content,
      type: getClipType(clip),
      createdAt: clip.created_at,
      expiresAt: clip.expires_at
    }));

    return {
      statusCode: 200,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ roomId: sanitizedRoomId, clips })
    };
  } catch (error) {
    return { statusCode: 500, body: JSON.stringify({ error: error.message }) };
  }
};
