# WindowChat 💬

A nostalgic Windows 98-style retro chat application with modern real-time features. Create or join private chat rooms with password protection, end-to-end encryption, and rich media sharing capabilities.

## Features

### Core Chat Functionality
- **Real-time Messaging** — Instant message delivery with Supabase real-time subscriptions
- **Private Chat Rooms** — Create or join rooms by ID with optional password protection
- **Read Receipts** — See when others have read your messages
- **Typing Indicators** — Know when someone is typing in the room
- **Status Tracking** — View online members and message counts

### Media & Content
- **File Sharing** — Upload and share images, videos, documents, and audio files (up to 10 MB)
- **Camera Snapshots** — Take instant snapshots directly from your webcam
- **Voice Recording** — Record and share voice messages
- **Media Preview** — View images and media directly in the chat interface
- **Link Detection** — Automatically detect and render clickable links

### Security & Privacy
- **End-to-End Encryption** — Optional per-room encryption with shared cryptographic keys
- **Anonymous Sessions** — Join without creating an account
- **Password-Protected Rooms** — Secure rooms with per-user passwords
- **Admin Controls** — Room administrators can manage encryption, passwords, and room content

### Windows 98 Aesthetic
- **Retro UI Design** — Authentic Windows 98 visual styling
- **Classic Controls** — Status bar, title bar, and window controls
- **Nostalgic Experience** — Brings back the charm of late 90s internet culture

## Tech Stack

### Frontend
- **React 19** — Modern React with latest features
- **TanStack Router** — Type-safe file-based routing
- **TanStack Start** — Full-stack React framework with SSR support
- **TanStack Query** — Server state management and data fetching
- **Tailwind CSS 4** — Utility-first styling
- **Radix UI** — Accessible component primitives
- **React Hook Form** — Efficient form state management

### Backend & Database
- **Supabase** — PostgreSQL database with real-time capabilities
- **Supabase Auth** — Anonymous and session-based authentication
- **Supabase Storage** — Media file hosting and retrieval
- **Edge Functions** — Server-side operations (room admin functions)

### Build & Development
- **Vite** — Lightning-fast build tool
- **TypeScript** — Type-safe development experience
- **Bun** — Fast JavaScript runtime and package manager
- **ESLint & Prettier** — Code quality and formatting

## Project Structure

```
windowchat/
├── src/
│   ├── routes/
│   │   ├── __root.tsx          # Root layout and error handling
│   │   └── index.tsx           # Main chat interface
│   ├── components/
│   │   ├── ChatRoom.tsx        # Main chat room component
│   │   ├── LoginModal.tsx      # Room login/creation
│   │   ├── ScreenNameDialog.tsx # User name selection
│   │   ├── CameraModal.tsx     # Camera snapshot capture
│   │   ├── VoiceRecorderModal.tsx # Voice message recording
│   │   ├── MediaPreviewModal.tsx  # Full-screen media viewer
│   │   └── ...
│   ├── lib/
│   │   ├── rooms.ts            # Room management (create, join, settings)
│   │   ├── roomCrypto.ts       # Encryption/decryption utilities
│   │   ├── chat.ts             # Message sending and media handling
│   │   ├── roomAdmin.functions.ts # Server-side admin operations
│   │   └── ...
│   ├── integrations/
│   │   └── supabase/           # Supabase client setup
│   ├── types/
│   │   └── index.ts            # TypeScript type definitions
│   ├── styles.css              # Global styles
│   └── server.ts               # Server entry point with error handling
├── supabase/
│   └── ...                     # Supabase schema and migrations
├── public/
│   └── ...                     # Static assets
├── package.json                # Dependencies and scripts
├── vite.config.ts              # Vite configuration
├── tsconfig.json               # TypeScript configuration
└── AGENTS.md                   # Lovable integration info
```

## Getting Started

### Prerequisites
- Node.js/Bun runtime
- Supabase account and project

### Installation

1. **Clone the repository**
   ```bash
   git clone https://github.com/x7en/windowchat.git
   cd windowchat
   ```

2. **Install dependencies**
   ```bash
   bun install
   # or
   npm install
   ```

3. **Set up environment variables**
   
   Create a `.env` file in the root directory:
   ```env
   VITE_SUPABASE_URL=your_supabase_project_url
   VITE_SUPABASE_ANON_KEY=your_supabase_anon_key
   ```

4. **Run the development server**
   ```bash
   bun run dev
   # or
   npm run dev
   ```

   Open [http://localhost:5173](http://localhost:5173) in your browser.

### Build for Production

```bash
bun run build
# or
npm run build
```

The production build will be optimized and ready for deployment.

## Usage

### Creating a Room
1. Launch the app and click "Create a new room"
2. Enter a room name and optional password
3. Optionally enable encryption (you'll receive a key to share with participants)
4. Save your recovery phrase for admin reclamation

### Joining a Room
1. Enter the room ID shared by another user
2. Enter the password if the room is protected
3. Choose your screen name
4. Start chatting!

### Sharing Media
- **Files** — Click "Attach" and select any file (max 10 MB)
- **Camera** — Click "Take Snapshot" to capture from your webcam
- **Voice** — Click "Record Voice" to send audio messages

### Admin Features
Only room administrators can:
- Toggle end-to-end encryption on/off
- Change or remove room password
- View and share the encryption key with new members
- Clear all messages in the room
- Delete the room permanently

## How It Works

### Message Flow
1. User types and sends a message
2. If encryption is enabled, the message is encrypted client-side
3. Message is transmitted to Supabase database
4. Real-time subscription broadcasts the message to all room members
5. Recipients decrypt (if needed) and render the message

### Media Handling
1. Media file is uploaded to Supabase Storage (encrypted if room has encryption enabled)
2. Storage path is stored in the message record
3. On retrieval, media is downloaded and decrypted client-side
4. Media is displayed inline in the chat interface

### Real-time Features
- **Presence Tracking** — Members' online status via Supabase presence channels
- **Typing Indicators** — Broadcast events notify others when someone is typing
- **Read Receipts** — Polling updates track when each member last read messages
- **Message Sync** — PostgreSQL changes broadcast new messages instantly

## Security Considerations

### Encryption
- **Client-Side Only** — Encryption/decryption happens in the browser
- **Shared Keys** — Room administrators share encryption keys with new members
- **Optional** — Rooms can operate without encryption for simpler use cases

### Privacy
- **Anonymous** — Users can join without creating accounts
- **Ephemeral Sessions** — Session data is stored locally in browser storage
- **No Tracking** — No analytics or tracking beyond necessary operational data

## Deployment

This project is built with Lovable integration and includes:
- Server-side rendering (SSR) via TanStack Start
- Cloudflare Workers deployment support
- Automatic schema updates via Supabase

### Deploy to Cloudflare Workers

```bash
bun run build
# Follow deployment instructions from your hosting provider
```

## Configuration

### Environment Variables
- `VITE_SUPABASE_URL` — Your Supabase project URL
- `VITE_SUPABASE_ANON_KEY` — Supabase anonymous key for client-side auth

### Tailwind CSS
Customization available in `components.json` for shadcn/ui component styling.

## Development

### Commands
```bash
bun run dev        # Start development server
bun run build      # Build for production
bun run build:dev  # Build in development mode
bun run preview    # Preview production build
bun run lint       # Run ESLint
bun run format     # Format code with Prettier
```

### Code Style
- **ESLint** — Enforces React and TypeScript best practices
- **Prettier** — Auto-formats code on save
- **TypeScript** — Full type safety across the codebase

## Limitations

- **File Size** — Maximum 10 MB per file
- **Media Types** — Images, videos, audio, and common document formats supported
- **Encryption** — Requires manual key sharing between members
- **Room Persistence** — Rooms are permanent until admin deletes them

## Browser Support

Works best on modern browsers with:
- WebRTC support (for camera/voice features)
- WebCrypto API (for encryption)
- IndexedDB (for local key storage)

## Future Enhancements

Potential improvements:
- Direct message support between users
- Room moderation tools (muting, banning)
- User profiles and avatars
- Message search and history
- Room invitations and QR codes
- Mobile app version
- Message reactions and editing

## License

This project is private. See AGENTS.md for Lovable integration information.

## Support

For issues or questions, please check:
1. `.env` configuration
2. Supabase project connectivity
3. Browser console for error messages
4. Supabase dashboard for database status

## Contributing

This is a private project connected to Lovable. When contributing:
- Avoid rewriting published git history
- Keep branches in working state
- Test thoroughly before pushing

---

Made with ❤️ using TypeScript, React, and Supabase
