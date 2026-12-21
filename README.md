# Copy Paste - Cross-device Clipboard Sync

A room-based clipboard app for sharing text, images, and ZIP files across devices.

## Local Development

1. Install dependencies:
```bash
npm install
```

2. Run the development server:
```bash
npm run dev
```

3. Open http://localhost:5173 (Vite proxies API requests to the local server).

## Netlify Deployment

### Prerequisites

1. Create a free Supabase account at https://supabase.com
2. Create a new project
3. Go to Settings > API and note down:
   - Project URL (SUPABASE_URL)
   - anon public key (SUPABASE_ANON_KEY)

### Database Setup

Run this SQL in your Supabase SQL Editor:

```sql
-- Create clips table with expiration
CREATE TABLE IF NOT EXISTS clips (
  id TEXT PRIMARY KEY,
  room_id TEXT NOT NULL,
  content TEXT NOT NULL,
  type TEXT NOT NULL DEFAULT 'text',
  created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
  expires_at TIMESTAMP WITH TIME ZONE NOT NULL
);

-- Create index for faster queries
CREATE INDEX IF NOT EXISTS idx_clips_room_id ON clips(room_id);
CREATE INDEX IF NOT EXISTS idx_clips_created_at ON clips(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_clips_expires_at ON clips(expires_at);

-- Also upgrades an existing table that does not yet have the type column.
ALTER TABLE clips ADD COLUMN IF NOT EXISTS type TEXT NOT NULL DEFAULT 'text';

-- Enable Row Level Security (optional, for public access)
ALTER TABLE clips ENABLE ROW LEVEL SECURITY;

-- Allow public read/write access
DROP POLICY IF EXISTS "Public read access" ON clips;
CREATE POLICY "Public read access" ON clips FOR SELECT USING (true);
DROP POLICY IF EXISTS "Public insert access" ON clips;
CREATE POLICY "Public insert access" ON clips FOR INSERT WITH CHECK (true);
DROP POLICY IF EXISTS "Public delete access" ON clips;
CREATE POLICY "Public delete access" ON clips FOR DELETE USING (true);
```

### Image and ZIP Storage Setup

Images up to 6 MB upload directly to Supabase Storage without signing in. Large ZIP
files use resumable TUS uploads and require anonymous sign-ins. ZIPs can be up to
5 GB, subject to your Supabase project's plan and storage limits. In Supabase, enable
anonymous sign-ins under **Authentication > Providers > Anonymous Sign-Ins** for ZIP
uploads, then run:

```sql
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'shared-files',
  'shared-files',
  true,
  5368709120,
  ARRAY['image/*', 'application/zip', 'application/x-zip-compressed']
)
ON CONFLICT (id) DO UPDATE SET
  public = EXCLUDED.public,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

DROP POLICY IF EXISTS "Room members can upload shared files" ON storage.objects;
CREATE POLICY "Room members can upload shared files"
  ON storage.objects FOR INSERT TO anon, authenticated
  WITH CHECK (bucket_id = 'shared-files');

DROP POLICY IF EXISTS "Room members can delete shared files" ON storage.objects;
CREATE POLICY "Room members can delete shared files"
  ON storage.objects FOR DELETE TO anon, authenticated
  USING (bucket_id = 'shared-files');
```

The bucket is public so anyone with the room link can download its files. The 5 GB
limit is a requested bucket limit; Supabase may enforce a lower limit on your plan.
If you already set up the bucket, rerun the insert/delete policy statements so
anonymous image uploads and cleanup are allowed.

### Netlify Environment Variables

Set these in Netlify (the anon/publishable key is intended for browser use; never put
a service-role key in the frontend):

- `SUPABASE_URL`: Your Supabase project URL (used by Functions)
- `SUPABASE_ANON_KEY`: Your Supabase anon/publishable key (used by Functions)
- `VITE_SUPABASE_URL`: Your Supabase project URL
- `VITE_SUPABASE_ANON_KEY`: Your Supabase anon/publishable key

### Deploy

1. Connect your GitHub repo to Netlify
2. Set build command: `npm run build`
3. Set publish directory: `dist`
4. Deploy!

The app uses HTTP polling for room sync on Netlify. Text and file metadata are stored
in the `clips` table; image/ZIP bytes are stored in the `shared-files` bucket. Shared
clips expire after 10 minutes. Deleting a file clip also attempts to remove its
stored object.
