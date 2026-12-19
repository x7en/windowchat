// Error tracking integration point.
//
// In production, set SENTRY_DSN (or ERROR_TRACKING_DSN) to enable
// automatic error reporting. Without a DSN, this module is a no-op —
// errors are still logged via the structured logger but not forwarded
// to an external tracking service.
//
// This is deliberately lightweight: it avoids pulling in the full
// @sentry/node SDK at import time (which would bloat the bundle for
// users who don't configure it). When a DSN is set, the SDK is loaded
// lazily.

import { log } from "./logger";

const DSN = process.env.SENTRY_DSN ?? process.env.ERROR_TRACKING_DSN;
const ENVIRONMENT = process.env.NODE_ENV ?? "development";
const RELEASE = typeof __APP_VERSION__ !== "undefined" ? String(__APP_VERSION__) : undefined;

let initialized = false;

async function ensureInitialized(): Promise<boolean> {
  if (initialized) return DSN !== undefined;
  if (!DSN) {
    initialized = true;
    return false;
  }

  try {
    // Dynamic import — only loads Sentry when a DSN is configured.
    // The module is an optional peer dependency; if not installed,
    // the catch block falls back to structured logging.
    // Using a non-literal specifier so TypeScript doesn't require the
    // module to be installed at compile time.
    const moduleName = "@sentry/node";
    const Sentry = (await import(/* @vite-ignore */ moduleName)) as SentryLike;
    Sentry.init({
      dsn: DSN,
      environment: ENVIRONMENT,
      release: RELEASE,
      sendDefaultPii: false,
      tracesSampleRate: ENVIRONMENT === "production" ? 0.1 : 1.0,
    });
    sentryRef = Sentry;
    initialized = true;
    log.info("error_tracking_initialized", { environment: ENVIRONMENT });
    return true;
  } catch {
    log.warn("error_tracking_disabled", { reason: "sentry_sdk_not_installed" });
    initialized = true;
    return false;
  }
}

interface SentryLike {
  init(opts: Record<string, unknown>): void;
  captureException(error: unknown): void;
  withScope(
    cb: (scope: { setContext(name: string, value: Record<string, unknown>): void }) => void,
  ): void;
}

let sentryRef: SentryLike | undefined;

/**
 * Report an error to the configured tracking service (if any).
 * Always also logs via the structured logger as a fallback.
 */
export async function reportError(
  error: unknown,
  context?: Record<string, unknown>,
): Promise<void> {
  // Always log first — this is the guaranteed path.
  log.error("unhandled_error", { error: error as Error, ...context });

  const active = await ensureInitialized();
  if (!active) return;
  const Sentry = sentryRef;
  if (!Sentry) return;

  try {
    if (context) {
      Sentry.withScope((scope) => {
        for (const [key, value] of Object.entries(context)) {
          scope.setContext(key, { value });
        }
        Sentry.captureException(error);
      });
    } else {
      Sentry.captureException(error);
    }
  } catch {
    // Silently fail — the structured log above is the fallback.
  }
}
