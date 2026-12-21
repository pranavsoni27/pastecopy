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
ZIP files use Cloudflare R2 multipart uploads, so Supabase Storage and anonymous
sign-ins are not used. The application accepts ZIP files up to 5 GiB and uploads
them in 64 MiB parts. R2 objects are private; downloads use short-lived signed URLs.

#### Configure Cloudflare R2

1. In the Cloudflare dashboard, create an R2 bucket. Keep the bucket private.
2. Create an R2 API token with Object Read and Object Write access to that bucket.
3. Configure bucket CORS to allow uploads from the app's origins. Replace the
   example deployed origin with your Netlify URL:

   ```json
   [
     {
       "AllowedOrigins": [
         "https://your-site.netlify.app",
         "http://localhost:5173"
       ],
       "AllowedMethods": ["PUT"],
       "AllowedHeaders": ["*"],
       "ExposeHeaders": ["ETag"],
       "MaxAgeSeconds": 3600
     }
   ]
   ```

4. Add any custom-domain or preview deployment origins you use to the CORS rule.
   Then set these server-side environment variables in Netlify under
   **Site configuration > Environment variables**, then redeploy:
   - `R2_ACCOUNT_ID`: your Cloudflare account ID
   - `R2_BUCKET_NAME`: the bucket name you created
   - `R2_ACCESS_KEY_ID`: the access key ID from the R2 API token
   - `R2_SECRET_ACCESS_KEY`: the secret access key from the R2 API token

   Never add the R2 keys to `VITE_` variables or browser code.

For local development, set the same variables in PowerShell before starting the
server:

```powershell
$env:R2_ACCOUNT_ID = "your-account-id"
$env:R2_BUCKET_NAME = "your-bucket-name"
$env:R2_ACCESS_KEY_ID = "your-access-key-id"
$env:R2_SECRET_ACCESS_KEY = "your-secret-access-key"
npm run dev
```

In the R2 bucket's lifecycle settings, configure completed objects to expire after
one day and incomplete multipart uploads to be aborted after one day. The app also
attempts to delete ZIP objects when their room clips are explicitly deleted or cleaned
up after expiry; the lifecycle rules cover rooms that are never revisited.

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
ZIP metadata are stored in the `clips` table; ZIP bytes are stored privately in R2.
Shared clips expire after 10 minutes. The Netlify functions need the four R2
environment variables above to support ZIP uploads and downloads.
