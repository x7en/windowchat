import { QueryClient } from "@tanstack/react-query";
import { createRouter } from "@tanstack/react-router";
import { isServer } from "@tanstack/router-core/isServer";
import { routeTree } from "./routeTree.gen";

/**
 * Generate a per-request CSP nonce on the server, or read the existing
 * nonce from the <meta property="csp-nonce"> tag on the client.
 *
 * On the server, getRouter() is called once per request handler invocation,
 * so the nonce is unique per SSR response. On the client, the framework
 * itself reads the nonce from the meta tag and sets router.options.ssr.nonce
 * after hydration — returning undefined here is fine.
 */
function getNonce(): string | undefined {
  if (isServer) {
    // 18 random bytes → 24-char base64 string (safe for CSP nonce attribute).
    const bytes = new Uint8Array(18);
    crypto.getRandomValues(bytes);
    let binary = "";
    for (let i = 0; i < bytes.length; i++) {
      binary += String.fromCharCode(bytes[i]);
    }
    return btoa(binary);
  }
  // Client side: the framework reads from <meta property="csp-nonce">.
  return undefined;
}

export const getRouter = () => {
  const queryClient = new QueryClient();

  const router = createRouter({
    routeTree,
    context: { queryClient },
    ssr: { nonce: getNonce() },
    scrollRestoration: true,
    defaultPreloadStaleTime: 0,
  });

  return router;
};
