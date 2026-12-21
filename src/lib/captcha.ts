// M-4: CAPTCHA verification for anonymous session creation.
//
// Uses Cloudflare Turnstile (free, privacy-friendly). The client renders the
// Turnstile widget, obtains a token, and sends it to the verify-captcha Edge
// Function for server-side verification before creating an anonymous session.
//
// The site key is public and safe to expose in client code. The secret key
// lives only in the Edge Function's environment.
//
// Configuration:
//   VITE_TURNSTILE_SITE_KEY — Turnstile site key (client-side, public)
//   VITE_CAPTCHA_VERIFY_URL — URL of the verify-captcha Edge Function
//
// If VITE_TURNSTILE_SITE_KEY is not set, CAPTCHA is disabled (fail-open for
// development). In production, set this env var to enable the gate.

const TURNSTILE_SCRIPT_URL = "https://challenges.cloudflare.com/turnstile/v0/api.js";

let scriptLoaded = false;
let scriptPromise: Promise<void> | null = null;

/**
 * Loads the Turnstile script (once). Safe to call multiple times.
 */
export function loadTurnstileScript(): Promise<void> {
  if (scriptLoaded) return Promise.resolve();
  if (scriptPromise) return scriptPromise;

  scriptPromise = new Promise<void>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = TURNSTILE_SCRIPT_URL;
    script.async = true;
    script.defer = true;
    script.onload = () => {
      scriptLoaded = true;
      resolve();
    };
    script.onerror = () => reject(new Error("Could not load CAPTCHA script"));
    document.head.appendChild(script);
  });
  return scriptPromise;
}

/**
 * Whether CAPTCHA is enabled (site key is configured).
 */
export function isCaptchaEnabled(): boolean {
  return Boolean(getTurnstileSiteKey());
}

/**
 * Returns the Turnstile site key from env, or null if not configured.
 */
export function getTurnstileSiteKey(): string | null {
  return import.meta.env.VITE_TURNSTILE_SITE_KEY ?? null;
}

/**
 * Renders a Turnstile widget in the given container element.
 * Returns a promise that resolves with the token when the user completes
 * the challenge, or rejects on error/expire.
 */
export function renderTurnstile(container: HTMLElement): Promise<string> {
  const siteKey = getTurnstileSiteKey();
  if (!siteKey) {
    return Promise.reject(new Error("CAPTCHA site key not configured"));
  }

  return loadTurnstileScript().then(
    () =>
      new Promise<string>((resolve, reject) => {
        const w = window as unknown as {
          turnstile?: {
            render: (
              el: HTMLElement,
              opts: {
                sitekey: string;
                callback: (token: string) => void;
                "error-callback"?: () => void;
                "expired-callback"?: () => void;
                theme?: "light" | "dark" | "auto";
              },
            ) => string;
            remove: (id: string) => void;
          };
        };
        if (!w.turnstile) {
          reject(new Error("CAPTCHA failed to load"));
          return;
        }
        const widgetId = w.turnstile.render(container, {
          sitekey: siteKey,
          theme: "light",
          callback: (token: string) => resolve(token),
          "error-callback": () => reject(new Error("CAPTCHA error")),
          "expired-callback": () => reject(new Error("CAPTCHA expired")),
        });
        // Store widgetId for cleanup if needed.
        container.dataset.widgetId = widgetId;
      }),
  );
}

/**
 * Verifies a Turnstile token via the Edge Function.
 * Returns true if the token was verified server-side.
 */
export async function verifyCaptchaToken(token: string): Promise<boolean> {
  const verifyUrl = import.meta.env.VITE_CAPTCHA_VERIFY_URL;
  if (!verifyUrl) {
    // No verify URL configured — fail open in development.
    return true;
  }

  try {
    const resp = await fetch(verifyUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token }),
    });
    const data = await resp.json();
    return Boolean(data.verified);
  } catch {
    return false;
  }
}

/**
 * Removes a rendered Turnstile widget from a container.
 */
export function removeTurnstile(container: HTMLElement): void {
  const widgetId = container.dataset.widgetId;
  if (!widgetId) return;
  const w = window as unknown as {
    turnstile?: { remove: (id: string) => void };
  };
  w.turnstile?.remove(widgetId);
  delete container.dataset.widgetId;
}
