import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  Outlet,
  Link,
  createRootRouteWithContext,
  useRouter,
  HeadContent,
  Scripts,
} from "@tanstack/react-router";
import type { ReactNode } from "react";

import appCss from "../styles.css?url";

function NotFoundComponent() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <div className="max-w-md text-center">
        <h1 className="text-7xl font-bold text-foreground">404</h1>
        <h2 className="mt-4 text-xl font-semibold text-foreground">Page not found</h2>
        <p className="mt-2 text-sm text-muted-foreground">
          The page you're looking for doesn't exist or has been moved.
        </p>
        <div className="mt-6">
          <Link
            to="/"
            className="inline-flex items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
          >
            Go home
          </Link>
        </div>
      </div>
    </div>
  );
}

function ErrorComponent({ error, reset }: { error: unknown; reset: () => void }) {
  console.error(error);
  const router = useRouter();

  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <div className="max-w-md text-center">
        <h1 className="text-xl font-semibold tracking-tight text-foreground">
          This page didn't load
        </h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Something went wrong on our end. You can try refreshing or head back home.
        </p>
        <div className="mt-6 flex flex-wrap justify-center gap-2">
          <button
            onClick={() => {
              router.invalidate();
              reset();
            }}
            className="inline-flex items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
          >
            Try again
          </button>
          <a
            href="/"
            className="inline-flex items-center justify-center rounded-md border border-input bg-background px-4 py-2 text-sm font-medium text-foreground transition-colors hover:bg-accent"
          >
            Go home
          </a>
        </div>
      </div>
    </div>
  );
}

/**
 * Build the Content-Security-Policy header value with a per-request nonce.
 *
 * The nonce replaces 'unsafe-inline' for scripts — only inline scripts that
 * carry the matching nonce attribute execute. TanStack Router's <Scripts>,
 * <HeadContent>, and <Asset> components automatically add the nonce from
 * router.options.ssr.nonce.
 *
 * Styles still need 'unsafe-inline' because the Windows 98 UI components
 * inject inline styles. This is the one remaining relaxation.
 */
function buildCsp(nonce: string | undefined): string {
  // No 'unsafe-inline' fallback — if there's no nonce, scripts are blocked.
  // The nonce is always generated server-side per request, so this is the
  // normal path. The undefined case only happens in edge cases where it's
  // better to block all scripts than to allow arbitrary inline execution.
  const scriptSrc = nonce
    ? `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'`
    : "script-src 'self'";

  // M-9: Use the exact Supabase host instead of the wildcard *.supabase.co.
  // Derived from VITE_SUPABASE_URL (build-time) or SUPABASE_URL (runtime SSR).
  // Falls back to *.supabase.co only when the env var is absent.
  const supabaseUrl = import.meta.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL || "";
  let supabaseHost = "*.supabase.co";
  let supabaseWsHost = "*.supabase.co";
  try {
    const parsed = new URL(supabaseUrl);
    if (parsed.hostname) {
      supabaseHost = parsed.hostname;
      const parts = parsed.hostname.split(".");
      supabaseWsHost = parts.length > 2 ? `*.${parts.slice(1).join(".")}` : parsed.hostname;
    }
  } catch {
    // Invalid or empty URL — keep the wildcard fallback.
  }

  return [
    "default-src 'self'",
    scriptSrc,
    "style-src 'self' 'unsafe-inline'",
    `img-src 'self' data: blob: https://${supabaseHost}`,
    `media-src 'self' blob: https://${supabaseHost}`,
    `connect-src 'self' https://${supabaseHost} wss://${supabaseWsHost}`,
    "font-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join("; ");
}

export const Route = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  // Security + meta headers applied to every SSR response.
  headers: (ctx) => {
    const nonce = ctx.ssr?.nonce;
    const headers: Record<string, string> = {
      "Content-Security-Policy": buildCsp(nonce),
      "X-Frame-Options": "DENY",
      "Strict-Transport-Security": "max-age=31536000; includeSubDomains",
      "Referrer-Policy": "strict-origin-when-cross-origin",
      "X-Content-Type-Options": "nosniff",
      // Restrict browser features the app doesn't use. Camera and microphone
      // are allowed for same-origin only (voice messages + camera snapshots).
      "Permissions-Policy": [
        "camera=(self)",
        "microphone=(self)",
        "geolocation=()",
        "payment=()",
        "usb=()",
        "magnetometer=()",
        "gyroscope=()",
        "accelerometer=()",
        "interest-cohort=()",
      ].join(", "),
    };
    return headers;
  },
  head: (ctx) => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1" },
      { title: "window chat" },
      {
        name: "description",
        content: "A small, private, end-to-end encrypted chat room app you can host yourself.",
      },
      { property: "og:title", content: "window chat" },
      {
        property: "og:description",
        content: "A small, private, end-to-end encrypted chat room app you can host yourself.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
      { name: "twitter:title", content: "window chat" },
      {
        name: "twitter:description",
        content: "A small, private, end-to-end encrypted chat room app you can host yourself.",
      },
      // The nonce is exposed here so the client-side framework can read it
      // and set router.options.ssr.nonce for dynamically injected scripts.
      { property: "csp-nonce", content: ctx.ssr?.nonce ?? "" },
    ],
    links: [
      // Item 222-224 — Preload critical fonts with font-display: swap to
      // avoid FOIT (flash of invisible text). The woff2 format is served
      // first; browsers that don't support woff2 fall back to woff via
      // the @font-face src list in 98.css.
      {
        rel: "preload",
        href: "/98/ms_sans_serif.woff2",
        as: "font",
        type: "font/woff2",
        crossorigin: "",
      },
      {
        rel: "preload",
        href: "/98/ms_sans_serif_bold.woff2",
        as: "font",
        type: "font/woff2",
        crossorigin: "",
      },
      { rel: "stylesheet", href: "/98/98.css" },
      {
        rel: "stylesheet",
        href: appCss,
      },
    ],
  }),
  shellComponent: RootShell,
  component: RootComponent,
  notFoundComponent: NotFoundComponent,
  errorComponent: ErrorComponent,
});

function RootShell({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <head>
        <HeadContent />
      </head>
      <body>
        {children}
        <Scripts />
      </body>
    </html>
  );
}

function RootComponent() {
  const { queryClient } = Route.useRouteContext();

  return (
    <QueryClientProvider client={queryClient}>
      {/* Required: nested routes render here. Removing <Outlet /> breaks all child routes. */}
      <Outlet />
    </QueryClientProvider>
  );
}
