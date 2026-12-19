# ADR 0006: POLARIS dual-TOTP with independent keys

## Status

Accepted

## Context

POLARIS rooms need stronger access control than a single password. The
original design proposed a single TOTP mechanism. The user clarified that two
completely independent TOTP keys are required: one for identity verification
and one for password-level access.

## Decision

Implement a **dual-TOTP system** with two completely independent keys:

- **Key A (Identity)** — 5-digit TOTP, used to verify the user is who they
  claim to be.
- **Key B (Password)** — 8-digit TOTP, used as an additional password
  gate.
- **Keys are completely independent** — separate secrets, separate
  enrollment, separate verification, separate enable/disable. Neither is
  derived from the other.
- **Recovery bypasses both** — the recovery phrase resets both TOTP
  mechanisms to prevent permanent lockout. After recovery, TOTP must be
  re-enrolled.

## Consequences

- **Higher security** — an attacker needs both keys to gain access.
- **Recovery is safe** — the recovery phrase prevents permanent lockout if
  either TOTP secret is lost.
- **Migration comment was updated** — the initial migration comment said
  "8-digit identity, 6-digit password" but the final implementation is
  5-digit identity, 8-digit password (swapped per user clarification).
- **POLARIS uses existing room architecture** — not a separate system.

## Alternatives Considered

- **Single TOTP**: Rejected by the user — two independent keys required.
- **Derived keys** (Key B = HMAC(Key A, salt)): Rejected — the user
  explicitly required complete independence.
- **6-digit codes for both**: Rejected — the user specified 5-digit
  identity and 8-digit password.
