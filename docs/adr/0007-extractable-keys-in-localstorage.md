# ADR 0007: ECDH keys in localStorage as extractable base64

## Status

Accepted (with known risk)

## Context

Room encryption keys and user ECDH private keys are stored in `localStorage`
as base64-encoded strings. This makes them extractable — any XSS on the app
origin can read them. The alternative is non-extractable `CryptoKey` objects
stored in IndexedDB, which can be used for crypto operations but not
exported.

## Decision

Keep keys in `localStorage` as extractable base64 for now. This is a known
security risk (documented as A8 in `SECURITY-TODO.md`).

## Consequences

- **Key export is possible** — the "Show encryption key" feature can display
  the key for manual sharing to new devices.
- **XSS risk** — any successful XSS attack can exfiltrate all room keys.
  This is mitigated by a strict CSP with nonces and `strict-dynamic`, plus
  blocking SVG uploads (stored XSS vector).
- **No device-to-device key transfer** — keys must be manually copied. A
  future migration to IndexedDB + non-extractable keys would remove the
  "Show key" feature unless a key-distribution protocol (key packages) is
  used instead.

## Alternatives Considered

- **Non-extractable CryptoKey in IndexedDB**: The proper solution, but
  requires redesigning key distribution (can't show/export the key).
  Planned as a future security improvement.
- **WebAuthn**: Overkill for symmetric key storage and doesn't support
  AES-GCM key export.
