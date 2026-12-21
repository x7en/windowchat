# Component Reference

This document lists the React components in `src/components/` and their
purpose. WindowChat does not use Storybook; this is the component
documentation.

## Main Components

### `ChatRoom.tsx` (1,633 lines)

The main chat interface. Renders the message list, input bar, toolbar,
member list, and settings panel. Manages 46 state variables for messages,
encryption, typing indicators, presence, and media.

**Props:** `roomId`, `userId`, `screenName`, `encryptionKey?`

**Key state:** messages array, draft text, typing users, online members,
attachment preview, encryption state, key rotation progress.

**Decomposition planned** (autopsy item #106) — should be split into
`MessageList`, `MessageInput`, `Toolbar`, `MemberList`, `SettingsPanel`,
`KeyRotationDialog`.

### `PolarisDashboard.tsx` (1,045 lines)

The site admin dashboard. Shows room list, metrics, inactive user cleanup,
and POLARIS credential management.

**Access:** Requires `is_site_admin = true` on the profile.

### `LoginModal.tsx` (546 lines)

Room join/create modal. Handles room ID entry, password, recovery phrase,
encryption key input, and new room creation.

### `ScreenNameDialog.tsx` (506 lines)

Profile editor. Sets display name, bio, status, theme color, and avatar.
Includes the "Keep my account" (`prevent_deletion`) checkbox.

### `ProfileDialog.tsx`

Read-only profile view. Shows status, presence dot, theme color, and bio.

## Media Components

### `AudioVisualizer.tsx` (538 lines)

Microphone visualizer for voice messages. Uses a `ScriptProcessorNode`
with raw-sample min/max per pixel column (Win95 CD Player style).
Single navy `#000080` color. Does NOT connect mic to `ctx.destination`
(prevents feedback). Does NOT stop stream tracks on cleanup (MediaRecorder
owns the stream).

### `VoiceRecorderModal.tsx`

Voice message recording dialog. Records via `MediaRecorder`, shows the
visualizer and elapsed time.

### `AudioPlayer.tsx`

Audio playback component for voice messages.

### `CameraModal.tsx`

Camera snapshot capture using `getUserMedia`. Supports front/back camera
flip.

### `MediaPreviewModal.tsx`

Full-screen media viewer for images and videos.

## UI Components

### `ToolbarIcon.tsx`

Renders a toolbar icon from `public/icons/`. Props: `icon`, `label`,
`onClick`, `disabled`.

### `PixelIcon.tsx`

Renders pixel-art SVG icons (used for send button, emoji button, record
button).

### `PolarisIcons.tsx`

SVG icons for the POLARIS dashboard. Renders individual SVGs (sprite
sheet planned per autopsy item #335).

### `EmojiPicker.tsx`

Emoji selection panel with categories. Scrollable category sidebar.

### `EmoticonImg.tsx`

Renders an MSN-style emoticon from `public/msn-classic/`.

## Dialog Components

### `ConfirmDialog.tsx`

Reusable confirmation dialog with OK/Cancel buttons.

### `WarningDialog.tsx`

Alert dialog for warnings (e.g., encryption key display).

### `AnnouncementCard.tsx`

Renders an announcement as a card (not a toolbar button — user spec).

## Hooks

### `use-mobile.tsx`

Returns `true` if viewport width < 768px. Uses `matchMedia`.

**Planned hooks** (autopsy item #111): `useMessages`, `usePresence`,
`useTyping`, `useRoomSettings`, `useMediaUrl`, `useKeyRotation`,
`useRealtime`.
