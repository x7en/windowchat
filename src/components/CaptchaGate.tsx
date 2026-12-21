// M-4: CAPTCHA gate shown before anonymous session creation.
//
// Renders a Cloudflare Turnstile widget. When the user completes the
// challenge, the token is verified server-side via the verify-captcha Edge
// Function. On success, onVerified is called so the parent can proceed with
// anonymous session creation.
//
// If CAPTCHA is not configured (no site key), onVerified is called immediately
// with an empty token (fail-open for development).

import { useEffect, useRef, useState } from "react";
import {
  isCaptchaEnabled,
  renderTurnstile,
  removeTurnstile,
  verifyCaptchaToken,
} from "@/lib/captcha";

interface CaptchaGateProps {
  onVerified: () => void;
  onCancel?: () => void;
}

export function CaptchaGate({ onVerified, onCancel }: CaptchaGateProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [verifying, setVerifying] = useState(false);

  useEffect(() => {
    // If CAPTCHA isn't configured, skip immediately.
    if (!isCaptchaEnabled()) {
      onVerified();
      return;
    }

    let active = true;
    const container = containerRef.current;
    if (!container) return;

    renderTurnstile(container)
      .then(async (token) => {
        if (!active) return;
        setVerifying(true);
        const ok = await verifyCaptchaToken(token);
        if (!active) return;
        if (ok) {
          onVerified();
        } else {
          setError("CAPTCHA verification failed. Please try again.");
          setVerifying(false);
          // Re-render for retry
          removeTurnstile(container);
          renderTurnstile(container)
            .then(async (token2) => {
              if (!active) return;
              const ok2 = await verifyCaptchaToken(token2);
              if (active && ok2) onVerified();
              else if (active) {
                setError("CAPTCHA verification failed. Please refresh.");
                setVerifying(false);
              }
            })
            .catch(() => {
              if (active) {
                setError("CAPTCHA error. Please refresh the page.");
                setVerifying(false);
              }
            });
        }
      })
      .catch((err) => {
        if (active) {
          setError(err instanceof Error ? err.message : "CAPTCHA error");
          setVerifying(false);
        }
      });

    return () => {
      active = false;
      if (container) removeTurnstile(container);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (!isCaptchaEnabled()) {
    return null;
  }

  return (
    <div className="captcha-gate">
      <div className="captcha-gate__window">
        <div className="captcha-gate__titlebar">
          <span>Security Check</span>
        </div>
        <div className="captcha-gate__body">
          <p>Please complete the verification to continue.</p>
          <div ref={containerRef} className="captcha-gate__widget" />
          {verifying && <p className="captcha-gate__status">Verifying…</p>}
          {error && <p className="captcha-gate__error">{error}</p>}
          {onCancel && (
            <button className="captcha-gate__cancel" onClick={onCancel}>
              Cancel
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
