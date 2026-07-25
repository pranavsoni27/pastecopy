# Copy Paste - Cross-device Clipboard Sync

A simple clipboard sharing app that syncs text across devices in real-time.

## Local Development

1. Install dependencies:
```bash
npm install
```

2. Run the development server:
```bash
npm run dev
```

3. Open http://localhost:3000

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
CREATE TABLE clips (
  id TEXT PRIMARY KEY,
  room_id TEXT NOT NULL,
  content TEXT NOT NULL,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
  expires_at TIMESTAMP WITH TIME ZONE NOT NULL
);

-- Create index for faster queries
CREATE INDEX idx_clips_room_id ON clips(room_id);
CREATE INDEX idx_clips_created_at ON clips(created_at DESC);
CREATE INDEX idx_clips_expires_at ON clips(expires_at);

-- Enable Row Level Security (optional, for public access)
ALTER TABLE clips ENABLE ROW LEVEL SECURITY;

-- Allow public read/write access
CREATE POLICY "Public read access" ON clips FOR SELECT USING (true);
CREATE POLICY "Public insert access" ON clips FOR INSERT WITH CHECK (true);
CREATE POLICY "Public delete access" ON clips FOR DELETE USING (true);
```

### Environment Variables

Add these environment variables in Netlify:

1. Go to your Netlify site > Site settings > Environment variables
2. Add:
   - `SUPABASE_URL`: Your Supabase project URL
   - `SUPABASE_ANON_KEY`: Your Supabase anon public key

### Deploy

1. Connect your GitHub repo to Netlify
2. Set build command: `npm run build`
3. Set publish directory: `dist`
4. Deploy!

The app will use HTTP polling for real-time sync on Netlify (WebSockets not supported).
