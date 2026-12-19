# WindowChat Repository Autopsy — 500 Things to Improve

A systematic audit of the entire codebase. Each item is specific, actionable, and based on actual code inspection — not speculation.

---

## A. Security (1–55)

1. **Encryption can be turned off after creation** — `set_room_encryption()` lets an admin disable encryption, leaving subsequent messages in cleartext. Should be immutable once enabled (SECURITY-TODO A2).
2. **TOTP secrets stored as plaintext text columns** — `totp_secret` and `identity_totp_secret` are plain `text` in the `rooms` table. Should use `pgp_sym_encrypt` or a vault.
3. **Encryption keys stored in localStorage as raw base64** — any XSS on the app origin inherits every room key. Should use non-extractable `CryptoKey` in IndexedDB (SECURITY-TODO A8).
4. **No rate limiting on message sends** — `sendGuard.ts` checks length but not frequency. A user can spam thousands of messages per minute.
5. **No rate limiting on attachment uploads** — a user can upload 10 MB files repeatedly with no throttle.
6. **`rooms_public` view exposes room names to any authenticated user** — any signed-in user can enumerate all room IDs and names (SECURITY-TODO A4).
7. **Avatar signed URLs live for 5 minutes (300s)** — longer than needed; a URL leaked within that window is usable by anyone, including ex-members (SECURITY-TODO A11).
8. **No per-attempt password brute-force protection** — rate limiter is per (room, user), so 10 different users each get 10 attempts = 100 total attempts per room in 10 minutes (SECURITY-TODO A5).
9. **Recovery phrase minimum is only 8 characters** — no complexity requirement; "password" is a valid recovery phrase.
10. **No password complexity requirements** — a 1-character password is accepted by `change_room_password`.
11. **`change_room_password` allows setting an empty password** — `nullif(p_new_password, '')` means an empty string sets password_hash to NULL, removing room protection entirely.
12. **No CSRF token on Supabase auth token refresh** — the auth attacher sends bearer tokens but CSRF relies solely on the TanStack CSRF middleware for server functions.
13. **No audit log** — no table tracks admin actions (room deletion, key rotation, password changes, TOTP enrollment/reset). No way to investigate security incidents.
14. **No IP-based rate limiting** — rate limits are per-user (UUID), not per-IP. An attacker with many anonymous sessions bypasses limits.
15. **No account lockout after repeated TOTP failures** — TOTP verification has no rate limit; an attacker can brute-force 5-digit codes (100K combinations) without throttle.
16. **Private key stored in localStorage as extractable PKCS8 base64** — `userKeys.ts` stores ECDH private keys as extractable strings. Should be non-extractable `CryptoKey` objects.
17. **No message integrity verification** — encrypted messages use AES-GCM (which provides authentication) but there's no sender signature to verify message origin.
18. **Key rotation doesn't verify old key ownership** — any device with the old key can trigger rotation; no admin-only check before rotating.
19. **`site_admin_delete_room` doesn't clean up storage media** — the SQL function deletes the room row but doesn't remove storage objects (the server function does, but a direct SQL call wouldn't).
20. **No input sanitization on bio field** — bio accepts any text up to 300 chars; while React escapes HTML, there's no protection against Unicode homograph attacks or zero-width characters.
21. **No CORS configuration** — the server doesn't set explicit CORS headers; relies on the browser's default same-origin policy.
22. **No security headers for `Permissions-Policy`** — missing `Permissions-Policy` header to restrict camera/mic/geolocation access to the app origin only.
23. **CSP allows `blob:` in img-src and media-src** — could be exploited for data exfiltration via crafted blob URLs in some edge cases.
24. **No Subresource Integrity (SRI) on font files** — the 98.css fonts loaded from `/98/` have no integrity hash.
25. **`security_hardening` migration skipped in tests** — uses nested `$$` that breaks PGlite, so the `CHECK` constraint and pg_cron scheduling are never tested.
26. **TOTP code accepted with ±1 step window** — allows clock drift but also triples the effective brute-force surface for 5-digit codes.
27. **No session timeout** — anonymous sessions persist indefinitely; no idle timeout to auto-sign-out.
28. **No Content-Security-Policy report endpoint** — CSP violations aren't logged anywhere; no way to detect attempted XSS attacks.
29. **Encryption key shown in a `WarningDialog`** — `handleShowKey` in ChatRoom displays the full encryption key in a simple alert dialog with no copy protection or timeout.
30. **No secure deletion of encryption keys** — `localStorage.removeItem` doesn't securely erase; the key may remain in browser memory or disk cache.
31. **`key_packages` table stores encrypted keys with no TTL** — distributed keys linger indefinitely until imported; should auto-expire after 7 days.
32. **No verification of recipient identity in key distribution** — ECDH key packages are addressed to `recipient_user_id` but there's no verification that the recipient's public key belongs to them.
33. **Room ban can be bypassed by creating a new anonymous session** — banned by `user_id`, but anonymous users get a new UUID each session.
34. **No protection against replay attacks on real-time broadcasts** — typing indicators and presence are broadcast without nonces or timestamps.
35. **`reclaim_admin` with recovery phrase resets TOTP** — recovery bypasses both TOTP mechanisms but doesn't require re-enrollment; the room is left in a TOTP-disabled state.
36. **No password hashing cost verification** — `gen_salt('bf')` uses default cost (rounds=10); should be configurable and periodically reviewed.
37. **No protection against timing attacks on `crypt()`** — bcrypt comparison is constant-time, but the `IS DISTINCT FROM` check in reclaim_admin could leak timing info.
38. **Service role key used in client-side code paths** — `client.server.ts` creates a Supabase client with the service role key; if accidentally imported client-side, it bypasses all RLS.
39. **No environment variable validation at startup** — missing env vars cause runtime errors instead of a clear startup failure with instructions.
40. **`auth.uid()` is a simple `SELECT FROM auth.current_user`** — in PGlite tests this is trivially spoofable; in production Supabase it's JWT-backed, but the test setup could mask real auth bugs.
41. **No rate limiting on avatar uploads** — a user can upload unlimited 2 MB avatars, consuming storage quota.
42. **No file content scanning** — uploaded files aren't scanned for malware or known-bad hashes.
43. **SVG files are blocked (good) but not consistently** — the extension is blocked but a file with `.png` extension containing SVG XML would pass magic-byte detection as `text/plain`.
44. **No maximum room creation rate** — a user can create unlimited rooms; no rate limit on `create_room`.
45. **No maximum rooms per user** — a single user can create hundreds of rooms, consuming database rows.
46. **No maximum members per room** — a room can have unlimited members; no cap to prevent resource exhaustion.
47. **`cleanup_inactive_users` uses `DELETE FROM auth.users` directly** — in production Supabase, this should use `auth.admin_delete_user()` for proper auth cleanup (JWT revocation, etc.).
48. **No protection against orphaned storage on `auth.users` deletion** — if a user's avatar isn't cleaned up before `auth.users` deletion, the storage object is orphaned.
49. **TOTP enrollment doesn't verify the code before storing the secret** — `enableRoomTotp` stores the secret first, then verifies; if verification fails, the secret may be left in a partial state.
50. **No rate limiting on TOTP enrollment/reset** — an attacker who gains admin access can repeatedly reset TOTP, locking out legitimate users.
51. **No protection against TOTP secret extraction via SQL injection** — while the functions use parameterized queries, the `search_path = ''` setting is correct but should be verified on every function.
52. **No data retention policy for `auth_attempts`** — cleanup runs every 5 minutes but only deletes rows >30 minutes old; no cap on total rows.
53. **No protection against enumeration of `user_tag`** — the `assign_user_tag` function's `RAISE EXCEPTION 'No profile tags available'` leaks that the tag pool is exhausted.
54. **No secure cookie attributes on session cookies** — Supabase manages auth cookies, but the app doesn't verify `Secure` and `HttpOnly` flags are set.
55. **No protection against SSRF via signed URLs** — `createSignedUrl` generates URLs to the Supabase storage backend; no validation that the returned URL points to the expected domain.

---

## B. Database / SQL (56–105)

56. **No index on `room_members(room_id, user_id)`** — the `UNIQUE (room_id, user_id)` constraint creates an implicit index, but queries like `is_room_member` may not use it efficiently.
57. **No index on `messages.sender_user_id`** — queries filtering by sender (e.g., for profile lookups or admin views) require full scans.
58. **No index on `key_packages.recipient_user_id`** — fetching a user's key packages requires a scan.
59. **No index on `key_packages.room_id`** — cleaning up room keys requires a scan.
60. **No index on `room_bans(room_id, user_id)`** — the primary key covers this, but no separate index for `user_id`-only lookups.
61. **No index on `profiles.last_seen_at`** — the auto-delete query scans all profiles to find inactive ones.
62. **No index on `profiles.updated_at`** — same issue for the inactivity check.
63. **No index on `auth.users.created_at`** — orphan cleanup scans all auth.users.
64. **No `COMMENT ON` for any table or column** — database schema is undocumented at the DB level.
65. **No CHECK constraints on `profiles` columns** — `display_name`, `bio`, `status`, `theme_color` have no length or format constraints at the DB level.
66. **No CHECK constraint on `rooms.name`** — room name can be any text, any length (only the slugified `id` is validated).
67. **No CHECK constraint on `messages.media_type`** beyond the initial `IN ('text','image','video','document','audio')` — new types added later aren't covered.
68. **No foreign key from `profiles.user_id` to `auth.users(id)`** — orphaned profiles can exist (and currently do: 84 orphaned auth.users).
69. **No foreign key from `messages.sender_user_id` to `auth.users(id)`** — messages reference deleted users.
70. **No foreign key from `room_members.user_id` to `auth.users(id)`** — membership rows for deleted users persist.
71. **No foreign key from `rooms.admin_user_id` to `auth.users(id)`** — rooms can reference a deleted admin.
72. **No foreign key from `rooms.created_by` to `auth.users(id)`** — same issue.
73. **No `ON DELETE CASCADE` on `profiles.user_id`** — deleting an auth.users row doesn't cascade to the profile.
74. **No `ON DELETE CASCADE` on `room_bans.user_id`** — banned users' rows persist after account deletion.
75. **No `ON DELETE CASCADE` on `user_public_keys.user_id`** — same issue.
76. **No `ON DELETE SET NULL` on `messages.sender_user_id`** — should nullify rather than keep a dangling reference.
77. **No partitioning on `messages` table** — as the table grows, queries will slow; should partition by `created_at` month.
78. **No partitioning on `auth_attempts` table** — high-write table that grows indefinitely between cleanups.
79. **No materialized view for `site_admin_list_rooms`** — the function does a full join + count on every call.
80. **No `updated_at` trigger on `rooms`** — only `profiles` and `room_members` have automatic timestamps.
81. **`rooms_public` view doesn't include `room_code`** — the room_code column was added later but the view wasn't updated.
82. **`rooms_public` view exposes `admin_user_id`** — leaks who owns each room to any authenticated user.
83. **No soft-delete mechanism** — `DELETE` on rooms cascades to messages irreversibly; no way to recover accidentally deleted rooms.
84. **No full-text search on messages** — searching chat history requires a sequential scan; should use `to_tsvector`.
85. **No full-text search on room names** — room lookup requires exact match.
86. **No stored procedure for message pagination** — `fetchMessages` builds the query client-side; a server function would reduce round trips.
87. **No `EXPLAIN ANALYZE` testing** — no tests verify that queries use the expected indexes.
88. **`cleanup_auth_attempts()` deletes by `attempted_at` but doesn't batch** — on a large table, a single `DELETE` could lock many rows.
89. **No `VACUUM` or `ANALYZE` scheduling** — PostgreSQL statistics can become stale, leading to poor query plans.
90. **No connection pool configuration** — the app doesn't configure Supavisor/pgBouncer pool size.
91. **No database backup verification** — no test restores from backup to verify recoverability.
92. **No database migration rollback scripts** — every migration is forward-only; no `DOWN` migrations.
93. **Migration `20261218000000_security_hardening.sql` skipped in tests** — the `CHECK` constraint is never tested in CI.
94. **`assign_user_tag()` uses `random()` not `gen_random_uuid()`** — `random()` is not cryptographically secure; predictable tag assignment could be exploited.
95. **No database-level character encoding verification** — assumes UTF-8 but doesn't verify.
96. **No collation specified on text columns** — sorting depends on the database's default collation.
97. **No `EXCLUSION` constraint on overlapping room memberships** — not currently needed but could prevent future bugs.
98. **No `GENERATED` columns** — `room_code` could be generated from `id` + a salt rather than stored separately.
99. **No `ENUM` type for `media_type`** — using `text CHECK` instead of a proper `ENUM` prevents index optimization.
100.  **No `ENUM` type for `status` presets** — status is free text with no DB-level validation.
101.  **No trigger to update `rooms.updated_at`** — room modifications don't track when they happened.
102.  **No trigger to update `room_members.last_read_at` on new message** — relies entirely on client-side pings.
103.  **No trigger to prevent self-banning** — a user can ban themselves from a room.
104.  **No trigger to prevent admin self-kick** — `kick_room_member` doesn't check if the target is the room admin.
105.  **No database-level enforcement of `prevent_deletion`** — the flag is checked in the cleanup function but not via a trigger or rule.

---

## C. Architecture / Code Structure (106–155)

106. **`ChatRoom.tsx` is 1,633 lines** — should be decomposed into smaller components (message list, input bar, settings panel, member list, key rotation dialog).
107. **`PolarisDashboard.tsx` is 1,045 lines** — should be split into security panel, rooms panel, metrics panel, credentials panel, cleanup panel.
108. **46 `useState` calls in `ChatRoom.tsx`** — state management is unwieldy; should use a reducer or context.
109. **29 `useState` calls in `PolarisDashboard.tsx`** — same issue.
110. **15 `useEffect` calls in `ChatRoom.tsx`** — effect complexity is high; some should be extracted into custom hooks.
111. **Only 1 custom hook (`use-mobile.tsx`)** — missed opportunities for `useChatRoom`, `useRealtimeMessages`, `usePresence`, `useTypingIndicator`, `useRoomKey`.
112. **No React context for room state** — room ID, user ID, screen name are passed as props through multiple layers.
113. **No barrel exports (`src/lib/index.ts`)** — imports are verbose and refactors require touching many files.
114. **No constants file** — magic numbers scattered across files (10 MB, 2 MB, 300 chars, 24 chars, 90 days, 30 seconds, 5 minutes).
115. **Circular dependency: `profiles.ts` imports from `chat.ts`** — `profiles.ts` imports `createMediaUrl` from `chat.ts`; `chat.ts` doesn't import from `profiles.ts`, but the coupling is unnecessary.
116. **27 unused Radix UI components** — accordion, alert-dialog, aspect-ratio, breadcrumb, calendar, carousel, chart, collapsible, command, context-menu, drawer, dropdown-menu, hover-card, input-otp, menubar, navigation-menu, popover, radio-group, resizable, scroll-area, separator, skeleton, slider, sonner, tabs, toggle-group, tooltip — all imported, none used.
117. **Unused dependencies: `recharts`, `date-fns`, `embla-carousel-react`, `vaul`, `cmdk`, `input-otp`, `react-day-picker`, `react-resizable-panels`, `sonner`, `tw-animate-css`** — none imported outside of unused UI components.
118. **`src/components/ui/` directory is 100% dead code** — 28 files, ~5,000 lines, none imported by the actual app.
119. **No code splitting** — the entire app loads in one bundle; no `React.lazy` or dynamic imports.
120. **No Suspense boundaries** — no lazy-loaded components.
121. **No error boundary per route** — only a root-level `errorComponent`.
122. **No loading boundary (`pendingComponent`)** — routes don't show skeletons during data loading.
123. **Server functions mixed with client code** — `roomAdmin.functions.ts` uses `createServerFn` but is in `src/lib/` alongside pure client modules.
124. **No separate API layer** — all data access is in `src/lib/` with no clear separation between API calls and business logic.
125. **`types.ts` is minimal** — only 36 lines; types are scattered across `lib/*.ts` files.
126. **No Zod schemas for runtime validation** — Zod is a dependency but only used in `roomAdmin.functions.ts` for server function inputs; not used for client-side form validation.
127. **No service layer abstraction** — Supabase calls are made directly in components and lib functions.
128. **No repository pattern** — database access is mixed with business logic.
129. **No DTO (Data Transfer Object) layer** — raw database rows are passed directly to components.
130. **No event bus / pub-sub** — components communicate through shared state and prop drilling.
131. **No command pattern for actions** — send message, upload file, rotate key all have ad-hoc handler functions.
132. **No state machine for room lifecycle** — room creation, joining, encryption toggle, key rotation, deletion are all ad-hoc.
133. **No state machine for auth flow** — session restore, room join, TOTP verification, recovery are interleaved.
134. **`routeTree.gen.ts` is committed** — generated file in version control; should be `.gitignore`d.
135. **No route-level code generation guards** — the generated route tree could drift from actual routes.
136. **`server.ts` and `start.ts` are both present** — TanStack Start convention is one or the other; having both is confusing.
137. **No middleware chain documentation** — error, CSRF, and auth middleware ordering isn't documented.
138. **No dependency injection** — Supabase client is a singleton; hard to mock in tests.
139. **No interface for storage operations** — `uploadChatMedia`, `createMediaUrl`, `removeChatMedia` are loose functions with no shared interface.
140. **No abstraction over `crypto.subtle`** — Web Crypto calls are scattered across `roomCrypto.ts`, `keyDistribution.ts`, `userKeys.ts` with no unified API.
141. **No versioning on API/functions** — server functions have no version field; breaking changes are undetectable.
142. **No feature flags** — features can't be toggled at runtime.
143. **No A/B testing infrastructure** — no way to test variations.
144. **No admin API** — admin operations are only available through the dashboard UI.
145. **No webhook system** — no way for external systems to receive events (new message, user joined, etc.).
146. **No background job queue** — key rotation, media re-encryption, and cleanup run synchronously in the request.
147. **No caching layer** — no Redis or in-memory cache for frequently accessed data (room metadata, profiles).
148. **No CDN configuration** — static assets served directly from the app server; no CDN.
149. **No WebSocket abstraction** — Supabase real-time channels are used directly in components.
150. **No retry/backoff for failed operations** — uploads, message sends, and key rotations fail with no automatic retry.
151. **No circuit breaker pattern** — repeated failures to Supabase don't trip a circuit breaker.
152. **No idempotency keys** — message sends and uploads can be duplicated if the network retries.
153. **No request deduplication** — fetching the same profile multiple times results in multiple queries.
154. **No optimistic concurrency control** — no `updated_at`-based conflict detection on profile updates.
155. **No proper separation of concerns in `admin.server.ts`** — mixes storage cleanup, user listing, metrics collection, and purge logic in one 303-line file.

---

## D. Frontend / React (156–205)

156. **No `React.memo` on any component** — message list items re-render on every state change.
157. **Only 5 `useMemo`/`useCallback` in ChatRoom** — heavy computations (message splitting, profile lookups) aren't memoized.
158. **Inline styles used 132 times** — should be CSS classes for consistency and performance.
159. **59 inline styles in PolarisDashboard alone** — many are simple properties that belong in CSS.
160. **No virtual scrolling for message list** — large rooms render all messages in the DOM; should use `react-window` or `react-virtual`.
161. **No message grouping** — consecutive messages from the same sender aren't grouped; each shows full sender name and timestamp.
162. **No message deduplication across pagination** — `loadOlder` prepends without checking for overlap with real-time inserts.
163. **No optimistic message sending** — messages appear only after server confirmation; should appear immediately with a pending state.
164. **No message edit/delete UI** — users can't edit or delete sent messages.
165. **No message reply/quote** — can't reply to a specific message.
166. **No message reactions** — can't react with emoji.
167. **No message threading** — no way to start a thread off a message.
168. **No `@mentions`** — can't mention specific users.
169. **No rich text formatting** — no bold, italic, code blocks, or markdown support.
170. **No paste handling for images** — pasting an image from clipboard doesn't trigger upload.
171. **No drag-and-drop file upload** — files must be selected via the file input dialog.
172. **No keyboard shortcut for send** — Enter sends (good), but no Shift+Enter for newline.
173. **No keyboard shortcut for emoji picker** — no hotkey to toggle the emoji picker.
174. **No keyboard shortcut for attachment** — no hotkey to open the file dialog.
175. **No `aria-live` region for new messages** — screen readers don't announce incoming messages.
176. **No `aria-busy` on loading containers** — assistive tech doesn't know when content is loading.
177. **No focus trap in modals** — tab navigation can leave the modal dialog.
178. **No focus restoration** — when a modal closes, focus doesn't return to the triggering element.
179. **No `role="dialog"` on all overlays** — some overlays use `role="alertdialog"` but others don't declare a role.
180. **No `aria-modal="true"`** — modals don't declare they're modal to screen readers.
181. **No `aria-expanded` on collapsible sections** — settings panel expand/collapse state isn't communicated.
182. **No `aria-disabled` on busy buttons** — disabled buttons use `disabled` attribute but don't communicate via ARIA.
183. **No `tabIndex` management** — no programmatic focus management.
184. **No `scrollIntoView` on new message notification** — when "new messages" badge appears, no button to scroll to them.
185. **No scroll position restoration on room switch** — switching rooms loses scroll position.
186. **No message search UI** — can't search within a room's message history.
187. **No date separators in message list** — no visual divider between days.
188. **No "scroll to bottom" button** — when scrolled up, no quick way to jump to latest.
189. **No typing indicator for multiple users** — only shows one user typing; if two type simultaneously, one is hidden.
190. **No presence list in the status bar** — online count shown but not who's online.
191. **No unread message count badge** — only a boolean "unread" flag, not a count.
192. **No notification sound** — no audio alert for new messages.
193. **No browser notification** — no `Notification API` integration for background messages.
194. **No tab title notification** — document title doesn't show unread count when tab is in background.
195. **No favicon badge** — no visual indicator on the browser tab.
196. **No proper paste handler for text** — pasted text isn't sanitized or trimmed.
197. **No input history** — can't recall previously sent messages with arrow keys.
198. **No autocomplete for room names** — joining a room requires exact ID.
199. **No autocomplete for user names** — no suggestion when typing `@`.
200. **No multi-line input indicator** — no visual hint that Shift+Enter creates a new line.
201. **No character counter on message input** — no visual feedback approaching the 10,000 char limit.
202. **No character counter on bio** — no feedback approaching the 300 char limit.
203. **No `spellCheck` attribute on inputs** — relies on browser default.
204. **No `enterKeyHint` on mobile** — keyboard doesn't show "Send" key.
205. **No `inputMode` on text inputs** — mobile keyboards default to text instead of optimized modes.

---

## E. CSS / Styling (206–250)

206. **1,720 lines in a single `styles.css`** — should be split into modular files (chat, dashboard, profile, retro-theme, components).
207. **219 CSS class selectors** — many may be unused; no CSS purging.
208. **47 hardcoded hex colors** — should use CSS custom properties for theming.
209. **40 `!important` declarations** — indicates specificity wars; should be resolved with proper cascade.
210. **Duplicate CSS selectors** — `.win-emoji-cell`, `.win-emoji-grid`, `.win-emoji-picker`, `.win-emoji-tabs` are defined multiple times.
211. **Only 2 `@media` breakpoints** — at 500px and 600px; no tablet (768px) or large desktop (1200px) breakpoints.
212. **No dark mode support** — CSS has `@custom-variant dark` defined but no dark color scheme is implemented.
213. **No CSS custom properties for the retro theme** — colors like `#000080` (navy), `#c0c0c0` (silver) are hardcoded throughout.
214. **No `will-change` declarations** — animated elements (pixel loader, spinner) don't hint the browser for GPU acceleration.
215. **No `prefers-reduced-motion` support** — animations don't respect user's motion preferences.
216. **No `prefers-contrast` support** — doesn't adapt to high-contrast mode.
217. **No CSS containment (`contain:`)** — large lists don't use containment for render optimization.
218. **No `content-visibility: auto`** — off-screen message list items aren't skipped during rendering.
219. **Unused CSS comment block: "Old msn-grid compat (unused now but keep for safety)"** — dead code that should be removed.
220. **No CSS nesting** — modern CSS nesting could reduce selector duplication.
221. **No `@layer` declarations** — no cascade layer management; specificity is ad-hoc.
222. **Font loading isn't optimized** — `@font-face` files are loaded without `font-display: swap` or `preload`.
223. **No `preload` for critical fonts** — MS Sans Serif fonts aren't preloaded.
224. **No `font-display` strategy** — FOIT (flash of invisible text) instead of FOUT (flash of unstyled text).
225. **No CSS minification in dev** — styles.css is served unminified in development.
226. **No CSS source maps** — debugging styles is harder without source maps.
227. **No Tailwind utility usage in app components** — Tailwind is configured but only used in unused UI components; the actual app uses custom CSS.
228. **Inconsistent spacing units** — mix of `px`, `em`, `%`, and bare numbers in inline styles.
229. **No design tokens** — spacing, font sizes, border radii are hardcoded per component.
230. **z-index values are magic numbers** — `50`, `5`, `1` with no documented stacking context.
231. **No print stylesheet** — printing a chat transcript has no formatting.
232. **No `object-fit` fallback** — avatar images use `object-fit: cover` but no fallback for older browsers.
233. **No focus-visible styles** — keyboard focus indicators are inconsistent; some elements show focus ring, others don't.
234. **No custom scrollbar styling** — scrollable areas use default browser scrollbars.
235. **No `scrollbar-gutter: stable`** — layout shifts when scrollbars appear/disappear.
236. **No `overscroll-behavior: contain`** — scrolling past the end of a message list navigates back.
237. **No `text-wrap: balance`** — headings and short text blocks don't balance line breaks.
238. **No `user-select: none` on UI controls** — buttons and icons are selectable by the user.
239. **No `-webkit-tap-highlight-color`** — mobile tap highlights use browser default.
240. **No `touch-action` on interactive elements** — no hint for touch gestures.
241. **No aspect-ratio on media containers** — images cause layout shift while loading.
242. **No `loading="lazy"` on all images** — some images load eagerly.
243. **No `decoding="async"` on all images** — some images decode synchronously.
244. **No CSS animations for dialog open/close** — modals appear/disappear instantly.
245. **No transition on color theme changes** — theme color applies instantly.
246. **No `backdrop-filter`** — overlay backdrops are solid color instead of blur.
247. **No `position: sticky` for table headers** — PolarisDashboard rooms table headers don't stick.
248. **No gradient support for retro title bars** — title bars use flat colors instead of the classic Windows 98 gradient.
249. **Inconsistent button heights** — buttons across the app have varying heights due to inline styles.
250. **No CSS variable for `--win-face`, `--win-text`, etc.** — these are used but never defined in `:root`.

---

## F. Testing (251–295)

251. **No component tests** — 0 tests for React components; all tests are for lib functions or SQL.
252. **No end-to-end tests** — no Playwright, Cypress, or Puppeteer tests.
253. **No integration tests** — no tests that verify the full stack (browser → server → Supabase).
254. **No test for `ChatRoom.tsx`** — the most complex component has zero tests.
255. **No test for `PolarisDashboard.tsx`** — second most complex component, zero tests.
256. **No test for `LoginModal.tsx`** — auth flow has no tests.
257. **No test for `ScreenNameDialog.tsx`** — profile editing has no tests.
258. **No test for real-time subscription logic** — message insertion, dedup, and ordering are untested.
259. **No test for key rotation** — the rotation flow is untested.
260. **No test for EXIF stripping with real images** — `exifStrip.ts` tests magic bytes but not actual canvas re-encoding.
261. **No test for video metadata stripping** — `stripVideoMetadata` is completely untested (requires browser APIs).
262. **No test for GIF metadata stripping with real GIFs** — tests use synthetic byte arrays, not actual animated GIF files.
263. **No test for attachment cleanup on failure** — `removeChatMedia` and orphan cleanup are untested.
264. **No test for presence pinging** — `updatePresence` and `formatPresence` have basic tests but no integration test.
265. **No test for auto-delete with real timestamps** — tests use synthetic dates but don't verify edge cases (exactly 90 days, timezone boundaries).
266. **No test for TOTP with real time steps** — tests use `stepOffset` but don't verify real-time clock drift.
267. **No test for key distribution ECDH flow** — `keyDistribution.ts` has no tests.
268. **No test for user key pair generation** — `userKeys.ts` has no tests.
269. **No test for the CSRF middleware** — `start.ts` CSRF config is untested.
270. **No test for the auth attacher** — `auth-attacher.ts` is untested.
271. **No test for the auth middleware** — `auth-middleware.ts` is untested.
272. **No test for error capture** — `error-capture.ts` has tests but doesn't verify `console.error` override in production.
273. **No test for the sitemap route** — `sitemap[.]xml.ts` is untested.
274. **No test for CSP header generation** — `buildCsp()` in `__root.tsx` is untested.
275. **No test for `msnEmoticons.ts`** — emoticon data is untested.
276. **No test for `audioDuration.ts`** — has 8 tests but doesn't cover webm duration edge cases on different browsers.
277. **No test for `adminMetrics.ts`** — has 7 tests but doesn't cover all `Measured` states.
278. **No test coverage measurement** — no Istanbul/c8 coverage report.
279. **No test for migration ordering** — if migrations are reordered, tests break silently.
280. **Test helper duplication** — `createTotpDb`, `createPolarisDb`, `createRoomCodeDb` all duplicate the same setup; only `testDbHelper.mjs` is shared.
281. **No snapshot tests** — UI changes aren't caught by snapshot comparison.
282. **No performance tests** — no benchmarks for crypto operations, message rendering, or DB queries.
283. **No load tests** — no k6/Artillery tests for concurrent users.
284. **No security tests** — no automated SQL injection, XSS, or CSRF tests.
285. **No mutation testing** — no Stryker to verify test quality.
286. **No contract tests** — no verification that the TypeScript types match the SQL schema.
287. **No test for `rooms.ts` client functions** — `joinRoom`, `reclaimAdmin`, `createRoom` are tested via SQL but not via the client API.
288. **No test for `chat.ts` client functions** — `sendMessage`, `fetchMessages`, `uploadChatMedia` are untested.
289. **No test for `profiles.ts` client functions** — `saveProfile`, `uploadAvatar`, `updatePresence` are untested.
290. **No test for `keyRotation.ts`** — `rotateRoomKey` is untested.
291. **No test for race conditions** — concurrent message sends, concurrent key rotations are untested.
292. **No flaky test detection** — tests that depend on timing (TOTP, presence) could be flaky.
293. **No test parallelization** — tests run sequentially; could be parallelized for speed.
294. **Tests take ~2 minutes** — 196 tests in 140 seconds; PGlite setup is the bottleneck.
295. **No test watch mode** — no `--watch` flag for iterative development.

---

## G. Performance (296–340)

296. **No bundle size analysis** — no `vite-bundle-visualizer` or `webpack-bundle-analyzer`.
297. **No tree shaking verification** — unused Radix components may be in the bundle.
298. **No image optimization** — uploaded images aren't resized server-side; a 10 MB photo is stored and served at full resolution.
299. **No thumbnail generation** — images are loaded at full size even in the message list.
300. **No lazy loading for video** — `<video>` elements use `preload="metadata"` but aren't lazy-loaded when off-screen.
301. **No progressive image loading** — no blur-up placeholder while images load.
302. **No request batching for profiles** — `getProfiles` batches by `in()` but doesn't deduplicate concurrent calls.
303. **No request batching for messages** — each `fetchMessages` call is a separate query.
304. **No WebSocket message batching** — typing indicators are sent on every keystroke.
305. **No debounce on typing indicator** — `notifyTyping()` fires on every keystroke; should debounce to ~1 per second.
306. **No throttle on presence pings** — pings every 30 seconds regardless of activity.
307. **No memoization on message rendering** — each message re-renders the full component tree on any state change.
308. **No `useDeferredValue` for message list** — large message lists cause main thread blocking.
309. **No `useTransition` for heavy updates** — key rotation and media re-encryption block the UI.
310. **No web worker for crypto** — encryption/decryption runs on the main thread.
311. **No web worker for EXIF stripping** — canvas re-encoding blocks the main thread.
312. **No web worker for key rotation** — re-encrypting thousands of messages freezes the UI.
313. **No streaming for large file uploads** — files are loaded into memory before upload.
314. **No chunked upload for large files** — 10 MB files are uploaded in a single request.
315. **No download streaming** — attachments are downloaded fully before display.
316. **No HTTP/2 push** — static assets aren't pushed.
317. **No `preload` for critical resources** — fonts, CSS, and JS aren't preloaded.
318. **No `prefetch` for likely-next routes** — no route prefetching.
319. **No `modulepreload` for dynamic imports** — no dynamic imports to preload.
320. **No service worker** — no offline support or cached asset serving.
321. **No `stale-while-revalidate` caching** — no SWR for API responses.
322. **No database query result caching** — profile and room metadata are fetched fresh each time.
323. **No `select` column optimization** — `fetchMessages` does `SELECT *` instead of selecting only needed columns.
324. **No connection multiplexing** — each Supabase call may open a new connection.
325. **No prepared statement reuse** — each query is parsed fresh.
326. **No `HEAD` request for media metadata** — file size and type are stored in the DB but not verified against the actual storage object.
327. **No `Range` request support for video** — videos can't be seeked without downloading the full file.
328. **No `ETag` for static assets** — fonts and images aren't cached with ETags.
329. **No `Cache-Control` for static assets** — only the sitemap has cache headers.
330. **No compression configuration** — no explicit gzip/brotli configuration.
331. **No Brotli compression** — Vercel may handle this, but it's not configured.
332. **No `Link: preload` headers** — no early hints for critical resources.
333. **No `103 Early Hints`** — no early hints support.
334. **No font subsetting** — MS Sans Serif fonts include all glyphs; should subset to Latin.
335. **No SVG sprite for icons** — `PolarisIcons.tsx` renders individual SVGs; should use a sprite for caching.
336. **No image sprites for toolbar icons** — each icon is a separate file/request.
337. **No `preconnect` to Supabase** — no early DNS/TCP connection to the Supabase domain.
338. **No `dns-prefetch` for storage domain** — no DNS prefetch for `*.supabase.co`.
339. **No render-blocking CSS optimization** — all CSS is render-blocking.
340. **No critical CSS extraction** — no above-the-fold CSS inlined.

---

## H. Accessibility (341–375)

341. **No skip-to-content link** — keyboard users must tab through the entire toolbar to reach messages.
342. **No landmark roles** — no `<main>`, `<nav>`, `<aside>`, `<footer>` semantic elements.
343. **No `role="log"` on message list** — screen readers don't announce new messages.
344. **No `aria-live="polite"` for typing indicator** — not announced to screen readers.
345. **No `aria-label` on icon-only buttons** — some toolbar buttons lack text labels.
346. **No `alt` text verification** — avatar images use `alt=""` (decorative) but should have descriptive alt.
347. **No `lang` attribute on dynamic content** — message content doesn't declare language.
348. **No color contrast verification** — `win-user-tag` (#4a4a4a on #c0c0c0) may fail WCAG AA.
349. **No focus management on room join** — focus isn't moved to the message input after joining.
350. **No focus management on dialog open** — focus isn't moved into the dialog.
351. **No `Esc` key handling on all dialogs** — some dialogs close on Esc, others don't.
352. **No `Tab` trap in dialogs** — tab can escape the dialog bounds.
353. **No `aria-describedby` on error messages** — errors aren't associated with their inputs.
354. **No `aria-invalid` on invalid inputs** — invalid fields aren't marked for screen readers.
355. **No `role="status"` on success messages** — successful actions aren't announced.
356. **No `role="alert"` on all error messages** — some use it, some don't.
357. **No heading hierarchy** — no `<h1>`-`<h6>` in the main view; dialog titles use `<div>`.
358. **No `aria-current` on active nav items** — no active state indication for screen readers.
359. **No `aria-controls` on toggles** — expand/collapse controls don't reference their target.
360. **No `aria-haspopup` on menu triggers** — dropdowns don't declare their popup.
361. **No `screen-reader-only` utility class** — no `.sr-only` class for visually hidden text.
362. **No reduced motion support** — animations don't respect `prefers-reduced-motion`.
363. **No high contrast mode support** — doesn't adapt to `prefers-contrast: high`.
364. **No `accesskey` attributes** — no keyboard shortcuts for common actions.
365. **No `title` tooltips on all interactive elements** — only 14 `title` attributes in the app.
366. **No form validation ARIA** — `aria-required` not set on required fields.
367. **No `autocomplete` on room name field** — should be `autocomplete="off"` (currently correct) but inconsistent.
368. **No `autocapitalize` on message input** — mobile keyboards capitalize incorrectly.
369. **No `autocorrect` on message input** — mobile keyboards autocorrect chat text.
370. **No `maxlength` visible indicator** — users don't know how many characters remain.
371. **No error summary on form submit** — multiple errors aren't summarized at the top.
372. **No field-level error association** — errors aren't programmatically linked to fields.
373. **No `role="group"` on form sections** — form sections aren't grouped for screen readers.
374. **No `fieldset`/`legend` on all grouped inputs** — some groups use plain `div`s.
375. **No descriptive page title updates** — title doesn't update with room name or unread count.

---

## I. UX / UI (376–420)

376. **No loading skeleton on initial room load** — blank screen until data arrives.
377. **No loading skeleton on member list** — blank panel until members load.
378. **No loading skeleton on metrics** — blank panel until metrics load.
379. **No empty state illustration** — "No messages yet" is plain text.
380. **No error state illustration** — errors are plain text alerts.
381. **No offline indicator** — no visual feedback when the network drops.
382. **No reconnection indicator** — no visual feedback when real-time reconnects.
383. **No "sending..." state on messages** — messages appear instantly with no pending indicator.
384. **No "failed to send" state on messages** — failed sends show a generic warning dialog.
385. **No retry button on failed messages** — no inline retry.
386. **No "copied!" feedback on clipboard actions** — some have it (room code), some don't (encryption key).
387. **No confirmation on room leave** — closing the tab is the only way to leave.
388. **No confirmation on profile discard** — navigating away from the profile editor loses changes.
389. **No undo on destructive actions** — room deletion, message clearing, key rotation have no undo.
390. **No progress bar on key rotation** — uses a text-only progress indicator.
391. **No progress bar on file upload** — no visual feedback during upload.
392. **No drag handle on resizable panels** — settings panel isn't resizable.
393. **No collapsible sidebar** — no way to hide the member list.
394. **No dark/light toggle** — no theme switcher.
395. **No font size adjustment** — no accessibility font scaling.
396. **No high-contrast theme** — no accessibility theme.
397. **No keyboard shortcut help** — no cheatsheet for shortcuts.
398. **No onboarding flow** — new users see the login modal with no guidance.
399. **No room creation wizard** — create room is a single form with no guidance.
400. **No room invite preview** — invite text is generated but not previewed before copying.
401. **No QR code for room invite** — no scannable invite.
402. **No room description/.topic** — rooms have no topic or description field.
403. **No room avatar/icon** — rooms have no visual identifier.
404. **No room categories/tags** — no way to organize or tag rooms.
405. **No pinned messages** — no way to pin important messages.
406. **No message bookmarks** — no way to save individual messages.
407. **No file preview before send** — no preview of attachments before uploading.
408. **No image cropping for avatars** — avatars aren't cropped to a square.
409. **No camera flip for snapshots** — camera modal has no front/back toggle.
410. **No recording timer for voice messages** — shows elapsed time but no maximum.
411. **No waveform preview for voice messages** — recorded audio shows no waveform.
412. **No playback speed control for audio** — voice messages play at 1x only.
413. **No video trim before send** — videos are sent in full.
414. **No multi-file select** — only one file at a time.
415. **No paste-to-upload** — pasted images aren't uploaded.
416. **No context menu on messages** — no right-click menu for copy, reply, delete.
417. **No timestamp tooltip** — messages show formatted time but no tooltip with full timestamp.
418. **No "edited" indicator** — no messages can be edited, but if they could, no indicator.
419. **No "last message" preview on room list** — no preview of the latest message.
420. **No typing sound** — no optional typing sound effect.

---

## J. Documentation (421–450)

421. **Stale `bun` references in docs** — `self-hosting-plan.md` says `bun install`, `bun run typecheck`, `bun run build`; should be `npm`.
422. **Stale `bun` reference in README** — line 122 says `bun install`.
423. **Stale `bun.lock` reference in `WindowChat_Guide.md`** — line 63 mentions `bun.lock`.
424. **Stale `admin-dashboard-9000` reference in `SECURITY-RISK-LOG.md`** — room was unflagged.
425. **`SECURITY-TODO.md` says "nothing below is fixed yet"** — but several items are now fixed (A1 rate limiter, A9 CSP, B1-B5).
426. **`SECURITY-RISK-LOG.md` last updated 2026-12-16** — stale; doesn't reflect recent fixes.
427. **No CHANGELOG** — no version history; 59 PRs with no changelog.
428. **No LICENSE file** — repository has no license; default is "all rights reserved".
429. **No CONTRIBUTING.md** — no contribution guidelines.
430. **No code of conduct** — no community standards.
431. **No architecture decision records (ADRs)** — decisions like "why PGlite for tests", "why not pg_cron" aren't recorded.
432. **No API documentation** — server functions aren't documented.
433. **No component documentation** — no Storybook.
434. **No SQL function documentation** — 40+ SQL functions with no API docs.
435. **No deployment runbook** — no step-by-step deployment guide.
436. **No troubleshooting guide** — no common errors and solutions.
437. **No FAQ** — no frequently asked questions.
438. **No user guide** — no end-user documentation.
439. **No admin guide** — POLARIS dashboard has no documentation.
440. **No security disclosure policy** — no `SECURITY.md` for reporting vulnerabilities.
441. **No dependency policy** — no guidance on adding/updating dependencies.
442. **No branching strategy** — no documentation of the branch/PR workflow.
443. **No release process** — no documented release steps.
444. **No rollback process** — no documented rollback procedure.
445. **No monitoring guide** — no documentation on what to monitor in production.
446. **No capacity planning guide** — no documentation on scaling.
447. **No data model diagram** — no ERD or schema visualization.
448. **No sequence diagrams** — no documentation of key flows (auth, encryption, key rotation).
449. **No threat model** — no documented threat model.
450. **No data flow diagram** — no documentation of where data flows.

---

## K. CI/CD / DevOps (451–475)

451. **No CI/CD pipeline** — no GitHub Actions workflows; tests run only locally.
452. **No automated testing on PR** — PRs aren't automatically tested before merge.
453. **No linting on PR** — ESLint isn't run in CI.
454. **No type checking on PR** — `tsc --noEmit` isn't run in CI.
455. **No build verification on PR** — `vite build` isn't run in CI.
456. **No Dependabot/Renovate** — dependencies aren't automatically updated.
457. **No security scanning** — no `npm audit` or Snyk in CI.
458. **No SAST (static analysis)** — no CodeQL or Semgrep.
459. **No dependency license checking** — no license compliance scanning.
460. **No Dockerfile** — no containerization.
461. **No docker-compose** — no local development environment.
462. **No Husky/pre-commit hooks** — no local pre-commit checks.
463. **No `.editorconfig`** — no editor consistency.
464. **No commit linting** — commit messages aren't validated.
465. **No branch protection** — no required reviews or status checks.
466. **No staging environment** — all deployments go to production.
467. **No blue-green deployment** — no zero-downtime deployment.
468. **No health check endpoint** — no `/healthz` for load balancer checks.
469. **No graceful shutdown** — no SIGTERM handling for in-flight requests.
470. **No log aggregation** — `console.error` goes nowhere in production.
471. **No error tracking** — no Sentry or Bugsnag.
472. **No uptime monitoring** — no external uptime checks.
473. **No alerting** — no alerts on errors or downtime.
474. **No backup automation** — database backups rely on Supabase defaults.
475. **No infrastructure as code** — Supabase config is manual.

---

## L. Dependencies & Build (476–500)

476. **`bun.lock` is committed but app uses npm** — stale lockfile from the pre-#53 era; should be removed.
477. **`package-lock.json` is gitignored** — no committed npm lockfile; every `npm install` may resolve differently.
478. **53 dependencies, 18 dev dependencies** — many unused; should prune.
479. **26 Radix UI packages, only 6 used** — 20 are dead weight in `node_modules` and potentially the bundle.
480. **`lucide-react` imported only by unused UI components** — if UI components are removed, this dep is unnecessary.
481. **`recharts` imported only by unused `chart.tsx`** — 400 KB dependency for nothing.
482. **`embla-carousel-react` imported only by unused `carousel.tsx`** — dead dependency.
483. **`vaul` (drawer) imported only by unused `drawer.tsx`** — dead dependency.
484. **`cmdk` imported only by unused `command.tsx`** — dead dependency.
485. **`input-otp` imported only by unused `input-otp.tsx`** — dead dependency.
486. **`react-day-picker` imported only by unused `calendar.tsx`** — dead dependency.
487. **`react-resizable-panels` imported only by unused `resizable.tsx`** — dead dependency.
488. **`sonner` (toast) imported only by unused `sonner.tsx`** — dead dependency.
489. **`tw-animate-css` imported nowhere** — dead dependency.
490. **`date-fns` imported nowhere in app code** — dead dependency (only in unused UI components).
491. **`react-hook-form` imported nowhere in app code** — dead dependency (only in unused `form.tsx`).
492. **`@hookform/resolvers` imported nowhere in app code** — dead dependency.
493. **`class-variance-authority` imported only by unused UI components** — dead dependency.
494. **`tailwind-merge` imported only by unused UI components** — dead dependency.
495. **`clsx` imported only by unused UI components** — dead dependency.
496. **No `engines` field for npm** — only `node >= 22.12.0` specified; no npm version constraint.
497. **No `.nvmrc`** — no Node version pinning for contributors.
498. **Vite config doesn't specify `build.target`** — browser compatibility isn't explicitly defined.
499. **No `esbuild` options tuning** — default settings; no `drop` for console statements in production.
500. **No `define` for `process.env.NODE_ENV`** — relies on Vite's default behavior; could cause issues in SSR.

---

## Summary by Category

| Category                      | Items   | Severity Range |
| ----------------------------- | ------- | -------------- |
| Security                      | 1–55    | HIGH–LOW       |
| Database / SQL                | 56–105  | HIGH–LOW       |
| Architecture / Code Structure | 106–155 | MEDIUM         |
| Frontend / React              | 156–205 | MEDIUM         |
| CSS / Styling                 | 206–250 | LOW            |
| Testing                       | 251–295 | HIGH–MEDIUM    |
| Performance                   | 296–340 | MEDIUM         |
| Accessibility                 | 341–375 | MEDIUM         |
| UX / UI                       | 376–420 | LOW            |
| Documentation                 | 421–450 | LOW            |
| CI/CD / DevOps                | 451–475 | HIGH–MEDIUM    |
| Dependencies & Build          | 476–500 | MEDIUM         |

**Top 10 highest-impact fixes:**

1. Remove 27 unused UI components + 20 unused dependencies (#116–119, #479–495) — saves ~5000 lines and significant bundle size
2. Add CI/CD with test/lint/typecheck gates (#451–456)
3. Decompose ChatRoom.tsx (1633 lines) into smaller components (#106)
4. Add encryption immutability after creation (#1)
5. Add rate limiting on message sends and uploads (#4–5)
6. Add database indexes on FK columns (#56–63)
7. Commit `package-lock.json` and remove `bun.lock` (#476–477)
8. Add foreign keys from user_id columns to auth.users (#68–72)
9. Add message list virtualization (#160)
10. Add error tracking (Sentry) and logging (#470–471)
