const { createClient } = require('@supabase/supabase-js');

exports.handler = async (event) => {
  if (event.httpMethod !== 'POST') {
    return { statusCode: 405, body: JSON.stringify({ error: 'Method not allowed' }) };
  }

  const supabaseUrl = process.env.SUPABASE_URL;
  const supabaseKey = process.env.SUPABASE_ANON_KEY;

  if (!supabaseUrl || !supabaseKey) {
    return { statusCode: 500, body: JSON.stringify({ error: 'Database configuration missing' }) };
  }

  const supabase = createClient(supabaseUrl, supabaseKey);

  try {
    const { roomId } = event.pathParameters;
    const body = JSON.parse(event.body);
    const content = body.content;

    if (!content || !content.trim()) {
      return { statusCode: 400, body: JSON.stringify({ error: 'Content is required' }) };
    }

    const sanitizedRoomId = roomId.replace(/[^a-zA-Z0-9-_]/g, '').slice(0, 32) || 'default';

    // First, get current clips to check if we need to delete old ones
    const { data: existingClips } = await supabase
      .from('clips')
      .select('id')
      .eq('room_id', sanitizedRoomId)
      .order('created_at', { ascending: false })
      .limit(5);

    // If we have 5 or more clips, delete the oldest ones
    if (existingClips && existingClips.length >= 5) {
      const idsToDelete = existingClips.slice(4).map(clip => clip.id);
      if (idsToDelete.length > 0) {
        await supabase.from('clips').delete().in('id', idsToDelete);
      }
    }

    // Add new clip
    const { data, error } = await supabase
      .from('clips')
      .insert([
        {
          room_id: sanitizedRoomId,
          content: content.trim().slice(0, 50000),
          created_at: new Date().toISOString()
        }
      ])
      .select()
      .single();

    if (error) throw error;

    // Get updated clips list
    const { data: updatedClips } = await supabase
      .from('clips')
      .select('*')
      .eq('room_id', sanitizedRoomId)
      .order('created_at', { ascending: false })
      .limit(5);

    const clips = updatedClips.map(clip => ({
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
