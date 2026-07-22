const { createClient } = require('@supabase/supabase-js');

exports.handler = async (event) => {
  const supabaseUrl = process.env.SUPABASE_URL;
  const supabaseKey = process.env.SUPABASE_ANON_KEY;

  if (!supabaseUrl || !supabaseKey) {
    return { statusCode: 500, body: JSON.stringify({ error: 'Database configuration missing' }) };
  }

  const supabase = createClient(supabaseUrl, supabaseKey);

  try {
    const { roomId } = event.pathParameters;
    const sanitizedRoomId = roomId.replace(/[^a-zA-Z0-9-_]/g, '').slice(0, 32) || 'default';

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
      createdAt: clip.created_at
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
