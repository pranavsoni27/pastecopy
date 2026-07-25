# Project Description - Copy Paste Clipboard Sharing App

## Overview
This is a personal clipboard-sharing website that allows syncing text across multiple devices without requiring login or user accounts. It operates on a single shared space model where users can paste text from any device and read/copy it from any other device. The app maintains only the 5 most recent history items and persists data across refreshes.

## Current Architecture

### Frontend
- **Framework**: Vanilla JavaScript with Vite for build tooling
- **Styling**: Custom CSS with CSS variables for theming (dark theme by default)
- **Key Features**:
  - Room-based sharing (URL parameter ?room=roomname)
  - Real-time sync via HTTP polling (2-second intervals)
  - Delete functionality with confirmation modal
  - Copy to clipboard functionality
  - Responsive design for mobile/desktop
  - Toast notifications for user feedback

### Backend Options

#### Local Development (Express Server)
- **File**: `server.js`
- **Technology**: Express.js with WebSocket support
- **Data Storage**: Local JSON file (`data/clips.json`)
- **API Endpoints**:
  - GET `/api/rooms/:roomId/clips` - Fetch room clips
  - POST `/api/rooms/:roomId/clips` - Add new clip
  - DELETE `/api/rooms/:roomId/clips/:clipId` - Delete clip
- **WebSocket**: `/ws` endpoint for real-time sync (not used in current implementation)
- **Data Model**: Each clip has unique ID (timestamp + random), content, and createdAt timestamp

#### Production (Netlify Functions)
- **Location**: `netlify/functions/` directory
- **Technology**: Netlify serverless functions with Supabase database
- **Functions**:
  - `get-clips.js` - GET endpoint for fetching clips
  - `add-clip.js` - POST endpoint for adding clips
  - `delete-clip.js` - DELETE endpoint for deleting clips
- **Database**: Supabase PostgreSQL with `clips` table
- **Configuration**: Uses environment variables (SUPABASE_URL, SUPABASE_ANON_KEY)

### Database Schema (Supabase)
```sql
CREATE TABLE clips (
  id TEXT PRIMARY KEY,
  room_id TEXT NOT NULL,
  content TEXT NOT NULL,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);
```

## Current Implementation Status

### Working Features
- ✅ Paste text from any device
- ✅ Read/copy text from any device
- ✅ Data persistence across refreshes
- ✅ Keep only 5 most recent history items
- ✅ Delete functionality with confirmation modal
- ✅ Real-time sync via HTTP polling
- ✅ Empty state handling
- ✅ Error handling with rollback
- ✅ Mobile-responsive design
- ✅ Delete icon on all history items (including current/latest)
- ✅ Confirmation modal with text preview
- ✅ Loading states during delete operations
- ✅ Accessibility features (aria-labels, focus trapping, keyboard navigation)

### Deployment Challenges
- ❌ Netlify doesn't support WebSocket connections (requires polling fallback)
- ❌ Local Express server cannot be deployed to Netlify (requires serverless functions)
- ❌ Database setup required for production (Supabase configuration)
- ❌ Environment variables need to be configured in Netlify dashboard

## Technical Stack

### Dependencies
- **Frontend**: Vite (build tool)
- **Local Backend**: Express.js, ws (WebSockets)
- **Production Backend**: @supabase/supabase-js, netlify-cli
- **Development**: concurrently (for running dev server + Vite)

### Build Configuration
- **Build Command**: `npm run build` (Vite build)
- **Output Directory**: `dist/`
- **Dev Command**: `npm run dev` (runs Express server + Vite concurrently)
- **Netlify Config**: `netlify.toml` handles API routing and SPA fallback

## Current Issues to Resolve

1. **Netlify Deployment Setup**:
   - Supabase project needs to be created
   - Database table needs to be set up with proper RLS policies
   - Environment variables (SUPABASE_URL, SUPABASE_ANON_KEY) need to be configured in Netlify
   - Dependencies need to be installed (@supabase/supabase-js, netlify-cli)

2. **API Routing**:
   - Netlify functions need proper routing configuration
   - API calls from frontend need to match Netlify function paths
   - CORS may need to be configured for cross-origin requests

3. **Real-time Sync**:
   - Currently using HTTP polling (2-second intervals)
   - WebSocket support removed for Netlify compatibility
   - May need optimization for better performance

## File Structure
```
copy-paste/
├── index.html              # Main HTML file
├── package.json            # Dependencies and scripts
├── vite.config.js          # Vite configuration
├── server.js               # Express server (local dev)
├── netlify.toml            # Netlify configuration
├── README.md               # Setup instructions
├── src/
│   ├── main.js            # Frontend JavaScript
│   └── style.css          # Styling
├── netlify/
│   └── functions/
│       ├── get-clips.js   # GET endpoint
│       ├── add-clip.js   # POST endpoint
│       └── delete-clip.js # DELETE endpoint
├── data/
│   └── clips.json        # Local storage (dev only)
└── dist/                  # Build output
```

## Key Code Patterns

### Frontend State Management
- Uses global variables for state (currentRoom, lastKnownClips, pollTimer)
- No framework - vanilla DOM manipulation
- Event-driven architecture for user interactions

### API Integration
- Fetch API for all HTTP requests
- Fallback pattern for WebSocket failures
- Error handling with user feedback via toasts

### Delete Implementation
- Modal-based confirmation with focus trapping
- Optimistic UI with rollback on error
- Animation for smooth deletion feedback

## Deployment Requirements

### For Local Development
1. Run `npm install`
2. Run `npm run dev`
3. Access at http://localhost:3000

### For Netlify Production
1. Create Supabase project and set up database
2. Configure environment variables in Netlify
3. Connect GitHub repository to Netlify
4. Set build command: `npm run build`
5. Set publish directory: `dist`
6. Deploy

## Current Git Status
- Repository: https://github.com/pranavsoni27/pastecopy.git
- Branch: main
- Latest commit includes Netlify Functions setup
- All changes pushed to GitHub

## Specific Problem Context
The user deployed to Netlify and encountered 404 errors for API endpoints because Netlify is a static hosting service that doesn't support the Express backend server. The solution involved converting the backend to Netlify serverless functions with Supabase as the database. The frontend has been updated to use HTTP polling instead of WebSockets since Netlify doesn't support WebSocket connections. The app currently shows "Connecting..." status because the WebSocket connection fails, and needs proper environment variable configuration and database setup to work on Netlify.
