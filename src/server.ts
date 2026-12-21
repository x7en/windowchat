import "./lib/error-capture";

import { consumeLastCapturedError } from "./lib/error-capture";
import { renderErrorPage } from "./lib/error-page";
import { log } from "./lib/logger";
import { reportError } from "./lib/error-tracking";

type ServerEntry = {
  fetch: (request: Request, env: unknown, ctx: unknown) => Promise<Response> | Response;
};

let serverEntryPromise: Promise<ServerEntry> | undefined;
const serverStartTime = Date.now();

async function getServerEntry(): Promise<ServerEntry> {
  if (!serverEntryPromise) {
    serverEntryPromise = import("@tanstack/react-start/server-entry").then(
      (m) => (m.default ?? m) as ServerEntry,
    );
  }
  return serverEntryPromise;
}

// ── Health check endpoint ──────────────────────────────────────────────
// Returns 200 JSON when the server process is alive and the entry module
// has loaded. Load balancers and Docker HEALTHCHECK probe this path.
// Does NOT check Supabase connectivity (that would make a slow health
// check that fails during transient DB hiccups); a separate readiness
// probe would do that if needed.
async function healthCheckResponse(): Promise<Response> {
  const entryLoaded = serverEntryPromise !== undefined;
  const uptimeMs = Date.now() - serverStartTime;
  return new Response(
    JSON.stringify({
      status: "ok",
      uptime_ms: uptimeMs,
      entry_loaded: entryLoaded,
      timestamp: new Date().toISOString(),
    }),
    {
      status: 200,
      headers: {
        "content-type": "application/json; charset=utf-8",
        "cache-control": "no-store",
      },
    },
  );
}

function isHealthCheck(request: Request): boolean {
  const url = new URL(request.url);
  return url.pathname === "/healthz" || url.pathname === "/api/health";
}

// ── Graceful shutdown ──────────────────────────────────────────────────
// Track in-flight requests so SIGTERM can wait for them to finish
// before the process exits. On platforms that don't send SIGTERM
// (Vercel serverless), this is a no-op.
let inflightRequests = 0;
let isShuttingDown = false;

function decrementInflight(): void {
  inflightRequests = Math.max(0, inflightRequests - 1);
}

function setupGracefulShutdown(): void {
  if (typeof process === "undefined" || !process.on) return;

  const shutdown = (signal: string) => {
    if (isShuttingDown) return;
    isShuttingDown = true;
    log.info("shutdown_started", { signal, inflight: inflightRequests });

    if (inflightRequests === 0) {
      log.info("shutdown_complete", { signal, reason: "no_inflight" });
      process.exit(0);
      return;
    }

    // Give in-flight requests up to 10 seconds to finish.
    const timeout = setTimeout(() => {
      log.warn("shutdown_forced", { signal, inflight: inflightRequests, reason: "timeout" });
      process.exit(1);
    }, 10_000);
    timeout.unref(); // Don't keep the process alive just for the timer.

    // Poll for in-flight requests to drain.
    const poll = setInterval(() => {
      if (inflightRequests === 0) {
        clearInterval(poll);
        clearTimeout(timeout);
        log.info("shutdown_complete", { signal, reason: "drained" });
        process.exit(0);
      }
    }, 200);
    poll.unref();
  };

  // Don't register handlers if already in an environment that manages
  // this (e.g. some serverless platforms). Check for process.on existence.
  process.on("SIGTERM", () => shutdown("SIGTERM"));
  process.on("SIGINT", () => shutdown("SIGINT"));
}

setupGracefulShutdown();
log.info("server_starting", { node: process.version });

// h3 swallows in-handler throws into a normal 500 Response with body
// {"unhandled":true,"message":"HTTPError"} — try/catch alone never fires for those.
async function normalizeCatastrophicSsrResponse(response: Response): Promise<Response> {
  if (response.status < 500) return response;
  const contentType = response.headers.get("content-type") ?? "";
  if (!contentType.includes("application/json")) return response;

  const body = await response.clone().text();
  if (!isH3SwallowedErrorBody(body)) return response;

  console.error(consumeLastCapturedError() ?? new Error(`h3 swallowed SSR error: ${body}`));
  void reportError(consumeLastCapturedError() ?? new Error("h3_swallowed_ssr_error"), { body });
  return errorResponse();
}

function isH3SwallowedErrorBody(body: string): boolean {
  try {
    const payload = JSON.parse(body) as { unhandled?: unknown; message?: unknown };
    return payload.unhandled === true && payload.message === "HTTPError";
  } catch {
    return false;
  }
}

/**
 * Security headers applied to every response that doesn't go through TanStack
 * Router's route-level headers() (error pages, 500s, non-route responses).
 * Route responses get their own headers from __root.tsx's headers() function,
 * which includes the CSP nonce. These are the baseline headers that should be
 * on every response regardless of how it was generated.
 */
function applySecurityHeaders(response: Response): Response {
  const headers = new Headers(response.headers);
  // Only set these if the route hasn't already set them.
  if (!headers.has("X-Frame-Options")) {
    headers.set("X-Frame-Options", "DENY");
  }
  if (!headers.has("Strict-Transport-Security")) {
    headers.set("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  }
  if (!headers.has("Referrer-Policy")) {
    headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  }
  if (!headers.has("X-Content-Type-Options")) {
    headers.set("X-Content-Type-Options", "nosniff");
  }
  if (!headers.has("Permissions-Policy")) {
    headers.set(
      "Permissions-Policy",
      "camera=(self), microphone=(self), geolocation=(), payment=(), usb=(), magnetometer=(), gyroscope=(), accelerometer=(), interest-cohort=()",
    );
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

function errorResponse(): Response {
  return new Response(renderErrorPage(), {
    status: 500,
    headers: { "content-type": "text/html; charset=utf-8" },
  });
}

export default {
  async fetch(request: Request, env: unknown, ctx: unknown) {
    // Health check — respond before loading the full server entry.
    if (isHealthCheck(request)) {
      return healthCheckResponse();
    }

    // Track in-flight requests for graceful shutdown.
    if (isShuttingDown) {
      // Reject new requests during shutdown with 503.
      return new Response(JSON.stringify({ error: "server shutting down" }), {
        status: 503,
        headers: {
          "content-type": "application/json; charset=utf-8",
          "retry-after": "5",
        },
      });
    }
    inflightRequests++;

    try {
      const handler = await getServerEntry();
      const response = await handler.fetch(request, env, ctx);
      const normalized = await normalizeCatastrophicSsrResponse(response);
      return applySecurityHeaders(normalized);
    } catch (error) {
      console.error(error);
      void reportError(error, { url: request.url });
      return applySecurityHeaders(errorResponse());
    } finally {
      decrementInflight();
    }
  },
};
