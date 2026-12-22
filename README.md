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

Images are optimized in the browser and stored in the `clips` table; they do not
require a Storage bucket or anonymous sign-ins. Source images can be up to 20 MB.
ZIP files use Backblaze B2's S3-compatible multipart API, so Supabase Storage and
anonymous sign-ins are not used. The application accepts ZIP files up to 5 GiB and
uploads them in 64 MiB parts. The B2 bucket should be private; downloads use
short-lived signed URLs.

Backblaze currently includes the first 10 GB of storage at no charge, plus free
egress up to 3x the monthly average stored data. This is a limited free allowance,
not unlimited free hosting: storage above 10 GB is billed, and direct-download
egress above the included allowance may be billed at $0.01/GB. Check the current
[Backblaze B2 pricing](https://www.backblaze.com/cloud-storage/pricing) and usage
before sharing large files frequently.

#### Configure Backblaze B2

1. Create or sign in to a [Backblaze account](https://www.backblaze.com/sign-up/cloud-storage)
   and enable **B2 Cloud Storage**.
2. Create a private bucket. Note its exact name, S3 endpoint, and region (for
   example, `https://s3.us-west-004.backblazeb2.com` and `us-west-004`). The
   endpoint and region are shown in the bucket details.
3. Under **B2 Cloud Storage > Application Keys**, create a key restricted to this
   bucket with **Read and Write** access. Copy the `keyID` and `applicationKey`;
   Backblaze displays the application key only once.
4. Configure bucket CORS to allow browser uploads from the app's origins. Replace
   the example origin with your actual Netlify URL:

   ```json
   [
     {
       "AllowedOrigins": [
         "https://zcp27.netlify.app",
         "http://localhost:5173"
       ],
       "AllowedMethods": ["PUT"],
       "AllowedHeaders": ["*"],
       "ExposeHeaders": ["ETag"],
       "MaxAgeSeconds": 3600
     }
   ]
   ```

5. Add any custom-domain or preview deployment origins you use to the CORS rule.
   Set these server-side environment variables in Netlify under
   **Site configuration > Environment variables**, then redeploy:
   - `B2_ENDPOINT`: the bucket's HTTPS S3 endpoint, including `https://`
   - `B2_BUCKET_NAME`: the exact bucket name
   - `B2_APPLICATION_KEY_ID`: the `keyID` from the restricted application key
   - `B2_APPLICATION_KEY`: the `applicationKey` shown once at key creation

   Never add B2 keys to `VITE_` variables or browser code.
   The endpoint includes the bucket region; do not add the region as a separate
   setting. B2's S3 API uses `us-east-1` for request signing.

For local development, set the same variables in PowerShell before starting the
server:

```powershell
$env:B2_ENDPOINT = "https://s3.us-west-004.backblazeb2.com"
$env:B2_BUCKET_NAME = "your-bucket-name"
$env:B2_APPLICATION_KEY_ID = "your-key-id"
$env:B2_APPLICATION_KEY = "your-application-key"
npm run dev
```

On this dedicated bucket, add a B2 lifecycle rule to hide files one day after
uploading, permanently delete hidden versions one day later, and cancel unfinished
large uploads after one day. This cleans up objects when a room is never revisited.
The app also attempts to delete ZIP objects when their clips are explicitly deleted
or cleaned up after expiry.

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

The app uses HTTP polling for room sync on Netlify. Text, optimized image data, and
ZIP metadata are stored in the `clips` table; ZIP bytes are stored privately in B2.
Shared clips expire after 10 minutes. The Netlify functions need the five
Backblaze B2 environment variables above to support ZIP uploads and downloads.
