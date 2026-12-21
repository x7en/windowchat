# WindowChat 💬

A nostalgic Windows 98-style retro chat application with modern real-time features. Create or join private chat rooms with password protection, end-to-end encryption, and rich media sharing capabilities.

- [Architecture and encryption guide](docs/WindowChat_Guide.md) — how the browser, server and Supabase work together, and where messages, keys and files live.
- [Fresh installation guide](docs/self-hosting-plan.md) — set up a new, empty Supabase project, verify it, build the Node server and operate it.

## Features

### Core Chat Functionality

- **Real-time Messaging** — Instant message delivery with Supabase real-time subscriptions
- **Private Chat Rooms** — Create or join rooms by ID with optional password protection
- **Read Receipts** — See when others have read your messages
- **Typing Indicators** — Know when someone is typing in the room
- **Status Tracking** — View online members and message counts
- **Profiles** — Choose a screen name, bio and avatar

### Media & Content

- **File Sharing** — Upload and share images, videos, documents, and audio files (up to 10 MB)
- **Camera Snapshots** — Take instant snapshots directly from your webcam
- **Voice Recording** — Record and share voice messages
- **Media Preview** — View images and media directly in the chat interface
- **Link Detection** — Automatically detect and render clickable links

### Security & Privacy

- **End-to-End Encryption** — Optional per-room encryption (locked at creation — cannot be turned off once enabled)
- **Anonymous Sessions** — Join without creating an account
- **Password-Protected Rooms** — Optional shared room password, separate from the encryption key
- **Admin Controls** — Room administrators can manage passwords, rotate keys, and room content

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
- **PostgreSQL functions and row-level security** — Room membership, settings and access rules
- **TanStack Start server functions** — Room and site administration, including file cleanup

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
│   ├── types.ts                # TypeScript type definitions
│   ├── styles.css              # Global styles
│   └── server.ts               # Server entry point with error handling
├── supabase/
│   ├── config.toml             # Local Supabase CLI settings
│   ├── migrations/
│   │   └── 20261212000000_windowchat.sql  # The single fresh-install baseline
│   └── legacy-migrations/      # Original 13 migrations, historical reference only
├── tests/
│   └── windowchat-baseline.test.mjs       # PGlite schema tests
├── public/
│   └── ...                     # Static assets
├── package.json                # Dependencies and scripts
├── vite.config.ts              # Vite configuration
├── tsconfig.json               # TypeScript configuration
└── AGENTS.md                   # Contribution and history notes
```

## Getting Started

### Prerequisites

- Node.js 22.12+ (or Bun 1.3+) for the toolchain
- A **new, empty** Supabase project with anonymous sign-ins enabled. The
  [baseline migration](supabase/migrations/20270106000000_baseline_schema.sql) creates the
  full schema (tables, functions, RLS policies, triggers), realtime publication and
  private `chat-media` bucket. The 25 original migrations are preserved in
  [`supabase/legacy-migrations/`](supabase/legacy-migrations/) for history. Read the
  [fresh installation guide](docs/OPERATIONS.md) first.

### Installation

1. **Clone the repository**

   ```bash
   git clone https://github.com/x7en/windowchat.git
   cd windowchat
   ```

2. **Install dependencies**

   ```bash
   npm install
   npm install
   ```

3. **Apply the schema, then configure the environment**

   Apply the [baseline migration](supabase/migrations/20270106000000_baseline_schema.sql)
   once to your empty project (`supabase db push`, the SQL editor or `psql`), then:

   ```bash
   cp .env.example .env.local
   ```

   Fill in the project URL and publishable key, plus the matching server variables from
   [Environment variables](#environment-variables). `.env` is no longer tracked; real
   environment files are ignored by Git. Never put the service-role key in a `VITE_*`
   variable.

4. **Run the development server**

   ```bash
   npm run dev
   npm run dev
   ```

   Open [http://localhost:5173](http://localhost:5173) in your browser.

### Build for Production

```bash
npm run build
npm run build
```

The build produces a Node server plus browser assets in `.output`. Run it with
`node .output/server/index.mjs` (or `npm run start`). The build does not provision
Supabase; apply the migration separately. A static-only host cannot run the admin server
functions.

## Usage

### Creating a Room

1. Choose a screen name on first visit, then select "Create Room".
2. Enter a room name, optional room password and admin recovery phrase.
3. Choose whether to enable encryption and save the invite privately.
4. Keep the recovery phrase separate. It restores admin access, not the encryption key.

### Joining a Room

1. Choose a screen name on first visit, then select "Join Room".
2. Paste the invite or enter the room ID and any required password.
3. For encrypted rooms, supply the shared key if this browser does not already have it.

### Sharing Media

- **Files** — Click "Attach" and select any file (max 10 MB)
- **Camera** — Click "Take Snapshot" to capture from your webcam
- **Voice** — Click "Record Voice" to send audio messages

### Admin Features

Only room administrators can:

- Enable end-to-end encryption (locked once enabled)
- Change or remove room password
- View and share the encryption key with new members
- Clear all messages in the room
- Delete the room permanently

## How It Works

### Message Flow

1. The browser prepares the message. For encrypted rooms it uses the locally loaded room key.
2. The browser inserts the message directly through the Supabase data API.
3. Supabase Realtime notifies subscribed room members of the new row.
4. Recipients decrypt encrypted content locally and render it alongside any plaintext history.

In an encrypted room, sending waits until the room settings and this device's key are
loaded. If the key is missing, text and attachments are both blocked, the draft is kept,
and the app explains how to paste the key. See
[encryption compatibility](docs/WindowChat_Guide.md#encryption-compatibility).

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
- **Persistent anonymous sessions** — The browser remembers the current identity. A screen name alone cannot restore it on a different device.
- **Local room keys** — A database backup cannot restore a lost encryption key. Keep your key somewhere safe before changing devices or site domains.

## Deployment

The [Vite configuration](vite.config.ts) is a plain Vite + TanStack Start setup that
builds a Nitro `node-server` bundle. Deploy the server runtime as well as browser assets:
a static-only host cannot run the [admin functions](src/lib/roomAdmin.functions.ts).
Database migrations, Auth settings and Storage are configured separately.

See the [fresh installation guide](docs/self-hosting-plan.md) for verification SQL, the
optional site-admin setup, the two-browser test checklist and operations guidance.

## Configuration

### Environment Variables

- `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY` — Public browser settings injected at build time.
- `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY` — Matching project settings for server-side authentication.
- `SUPABASE_SERVICE_ROLE_KEY` — Server-only secret for privileged cleanup. Supply at runtime through the server's secret store.
- `APP_ORIGIN` — Optional absolute origin used by `/sitemap.xml`; falls back to the request host.

### Tailwind CSS

Tailwind CSS 4 is configured for the error and 404 pages. The main chat UI uses
custom CSS in [`src/styles.css`](src/styles.css) with a Windows 98 aesthetic.

## Development

### Commands

```bash
npm run dev        # Start development server
npm run build      # Build for production
npm run build:dev  # Build in development mode
npm run preview    # Preview production build
npm run lint       # Run ESLint
npm run format     # Format code with Prettier
npm run typecheck  # TypeScript, no emit
npm run test       # PGlite schema tests for the baseline migration
```

### Code Style

- **ESLint** — Enforces React and TypeScript best practices
- **Prettier** — Auto-formats code on save
- **TypeScript** — Full type safety across the codebase

## Limitations

- **File Size** — Maximum 10 MiB per file; the storage bucket allows 12 MiB for encryption overhead
- **Media Types** — Images, videos, audio, and common document formats supported
- **Encryption** — Requires manual key sharing between members; a lost key cannot be recovered
- **Anonymous identity** — Clearing site data creates a new identity and drops room access
- **Room Persistence** — Rooms are permanent until an admin deletes them

## Browser Support

Works best on modern browsers with:

- WebRTC support (for camera/voice features)
- WebCrypto API (for encryption)
- `localStorage` (for room keys, the anonymous session and the last room/name)

## Future Enhancements

Potential improvements:

- Direct message support between users
- Room moderation tools (muting, banning)
- Message search and history
- Room invitations and QR codes
- Mobile app version
- Message reactions and editing

## License

This project is private. See [AGENTS.md](AGENTS.md) for contribution notes.

## Support

For issues or questions, please check:

1. `.env.local` against [`.env.example`](.env.example) — the app names any missing variable
2. Supabase project connectivity and that anonymous sign-ins are enabled
3. Browser console for error messages
4. Supabase logs for Auth, PostgREST, Realtime and Storage errors

## Contributing

This is a private project. When contributing:

- Avoid rewriting published git history
- Keep branches in working state
- Run `npm run typecheck`, `npm run test` and `npm run build` before pushing
- Never commit real environment files or service-role keys

---

Made with ❤️ using TypeScript, React, and Supabase
