# Sequence Diagrams

Key flows in WindowChat, documented as sequence diagrams.

## 1. Anonymous Authentication

```
Browser                 Supabase Auth          Server
   │                        │                     │
   │── anon signIn ────────▶│                     │
   │                        │── create user ──────│
   │◀─── session JWT ───────│                     │
   │                        │                     │
   │── attach JWT cookie ───────────────────────▶│
   │                        │                     │
   │── fetch / (with cookie)─────────────────────▶│
   │                        │                     │
   │                        │◀── verify JWT ──────│
   │                        │── user confirmed ──▶│
   │◀─── SSR HTML ────────────────────────────────│
```

## 2. Room Creation with Encryption

```
User            Browser         Server          Supabase DB      Storage
 │                │               │                │                │
 │── create room ─▶│               │                │                │
 │   + password    │               │                │                │
 │   + recovery    │               │                │                │
 │                 │── generate ──▶│                │                │
 │                 │   room key    │                │                │
 │                 │               │                │                │
 │                 │── create_room()──────────────▶│                │
 │                 │               │                │── insert room  │
 │                 │               │                │   + member     │
 │                 │               │                │   + tag        │
 │                 │◀── room_id ───────────────────│                │
 │                 │               │                │                │
 │                 │── store key ──│                │                │
 │                 │   in localStorage              │                │
 │                 │   (encKey:roomId)              │                │
 │                 │               │                │                │
 │◀── show invite ─│               │                │                │
 │   text + key    │               │                │                │
```

## 3. Encrypted Message Send

```
Sender          Browser         Server          DB         Recipient
 │                │               │               │            │
 │── type msg ───▶│               │               │            │
 │                │── encrypt ────│               │            │
 │                │   (AES-GCM)   │               │            │
 │                │   with room   │               │            │
 │                │   key         │               │            │
 │                │               │               │            │
 │                │── insert ────▶│               │            │
 │                │   ciphertext  │── INSERT ───▶│            │
 │                │               │               │            │
 │                │               │               │── Realtime │
 │                │               │               │   broadcast│
 │                │               │               │───────────▶│
 │                │               │               │            │
 │                │               │               │     ┌──────┤
 │                │               │               │     │      │
 │                │               │               │     │ decrypt
 │                │               │               │     │ (AES-GCM)
 │                │               │               │     │ with room
 │                │               │               │     │ key
 │                │               │               │     │      │
 │                │               │               │     └── show │
 │                │               │               │        plaintext│
```

## 4. Key Rotation

```
Admin           Browser         Server          DB         Members
 │                │               │               │            │
 │── rotate key ─▶│               │               │            │
 │                │── generate ──▶│               │            │
 │                │   new key    │               │            │
 │                │               │               │            │
 │                │── for each ──▶│               │            │
 │                │   member:    │               │            │
 │                │   ECDH encrypt│               │            │
 │                │   new key    │               │            │
 │                │   with their │               │            │
 │                │   public key │               │            │
 │                │               │               │            │
 │                │── store key ───────────────▶│            │
 │                │   packages   │  INSERT into  │            │
 │                │   in DB      │  key_packages │            │
 │                │               │               │            │
 │                │── update ───▶│               │            │
 │                │   room flag  │── UPDATE ───▶│            │
 │                │               │               │            │
 │                │── store new ─│               │            │
 │                │   key in     │               │            │
 │                │   localStorage│              │            │
 │                │               │               │            │
 │                │               │               │── Realtime│
 │                │               │               │   notify ─▶│
 │                │               │               │            │
 │                │               │               │    ┌───────┤
 │                │               │               │    │ fetch │
 │                │               │               │    │ key   │
 │                │               │               │    │ pkg   │
 │                │               │               │    │ ECDH  │
 │                │               │               │    │ decrypt│
 │                │               │               │    │ store │
 │                │               │               │    │ new   │
 │                │               │               │    │ key   │
 │                │               │               │    └───────┤
```

## 5. POLARIS TOTP Enrollment

```
Admin           Browser         Server          DB
 │                │               │               │
 │── enable POLARIS▶│              │               │
 │                │── generate ──▶│               │
 │                │   Key A secret│               │
 │                │   (5-digit)   │               │
 │                │── generate ──▶│               │
 │                │   Key B secret│               │
 │                │   (8-digit)   │               │
 │                │               │               │
 │                │── show QR ────│               │
 │                │   codes for   │               │
 │                │   Key A + B   │               │
 │                │               │               │
 │── scan QR ────▶│               │               │
 │   with auth    │               │               │
 │   app          │               │               │
 │                │               │               │
 │── enter codes ─▶│              │               │
 │   to verify    │── verify ────▶│               │
 │                │               │── store ────▶│
 │                │               │   secrets    │
 │                │               │   (plaintext)│
 │                │◀── success ───│               │
```

## 6. Media Upload with EXIF Stripping

```
User            Browser         Server          DB         Storage
 │                │               │               │            │
 │── select file ─▶│              │               │            │
 │                │── sanitize ──▶│               │            │
 │                │   Attachment  │               │            │
 │                │   - check     │               │            │
 │                │     magic     │               │            │
 │                │     bytes     │               │            │
 │                │   - strip     │               │            │
 │                │     EXIF      │               │            │
 │                │     (canvas   │               │            │
 │                │      re-encode│              │            │
 │                │      for img) │               │            │
 │                │   - block SVG │               │            │
 │                │               │               │            │
 │                │── encrypt ────│               │            │
 │                │   (if room    │               │            │
 │                │    encrypted) │               │            │
 │                │               │               │            │
 │                │── upload ────▶│               │            │
 │                │               │───────────────────────────▶│
 │                │               │               │            │
 │                │◀── path ───────────────────────────────────│
 │                │               │               │            │
 │                │── insert ────▶│── INSERT ───▶│            │
 │                │   message     │   message    │            │
 │                │   with path   │               │            │
 │                │               │               │── Realtime │
 │                │               │               │   broadcast│
```

## 7. Graceful Shutdown

```
Load Balancer     Server Process
     │                    │
     │── SIGTERM ────────▶│
     │                    │
     │                    │── set isShuttingDown = true
     │                    │── log "shutdown_started"
     │                    │
     │── new request ────▶│
     │◀── 503 + Retry-After│ (rejected)
     │                    │
     │                    │── wait for in-flight
     │                    │   requests to finish
     │                    │   (poll every 200ms)
     │                    │
     │                    │── all requests done
     │                    │── log "shutdown_complete"
     │                    │── process.exit(0)
     │                    │
     │  (or 10s timeout)  │
     │                    │── log "shutdown_forced"
     │                    │── process.exit(1)
```
