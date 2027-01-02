import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import { nitro } from "nitro/vite";

// Vercel sets VERCEL=1 during its builds and runs the result as a serverless
// function. Every other target (a VPS, a container, `node .output/server/index.mjs`)
// keeps the plain Node server. Set NITRO_PRESET to override either choice.
const preset = process.env.NITRO_PRESET || (process.env.VERCEL ? "vercel" : "node-server");

// Baked into the bundle so a stale cached build can be told apart from a fresh
// one. Vercel exposes the commit; local builds show the short sha plus a time.
const commit = (process.env.VERCEL_GIT_COMMIT_SHA || "").slice(0, 7);
const buildLabel = commit || `local-${new Date().toISOString().slice(5, 16)}`;
const buildTime = new Date().toISOString().slice(0, 16).replace("T", " ");

import pkg from "./package.json" with { type: "json" };
const appVersion = pkg.version;

export default defineConfig(({ command }) => ({
  define: {
    __BUILD_LABEL__: JSON.stringify(buildLabel),
    __BUILD_TIME__: JSON.stringify(buildTime),
    __APP_VERSION__: JSON.stringify(appVersion),
    // Make Node's environment check a compile-time constant so that dead-code
    // elimination can strip dev-only branches out of the production bundle.
    "process.env.NODE_ENV": JSON.stringify(command === "build" ? "production" : "development"),
  },
  // Target modern evergreen browsers. This lets the minifier downlevel syntax
  // (optional chaining, nullish coalescing) only where genuinely needed while
  // keeping native async/await, classes, and ES modules intact.
  // Item 225-226 — CSS source maps in dev for easier debugging; disabled in
  // production builds to keep the bundle lean.
  build: {
    target: "es2020",
    chunkSizeWarningLimit: 1500,
    cssCodeSplit: true,
    sourcemap: command === "build" ? false : true,
  },
  // In production, drop `console.*` and `debugger` statements from the bundle.
  // Vite 8 uses oxc (not esbuild) as its minifier, so we pass the compress
  // options through rolldown's output.minify, which accepts a full
  // MinifyOptions object. When this is an object Vite uses it directly instead
  // of its default `true`, so we spell out mangle/codegen to keep full
  // minification. The app's error-level logging routes through a dedicated
  // capture module, so losing raw console calls in prod is desirable.
  // H15: manualChunks splits the 191 KB emoticons data into its own chunk.
  rollupOptions: {
    output: {
      minify:
        command === "build"
          ? {
              compress: { dropConsole: true, dropDebugger: true },
              mangle: true,
            }
          : undefined,
      // I7: Split the 191 KB emoticons data into its own chunk. It loads
      // on demand (dynamic import in msnEmoticonLookup.ts), not in the
      // main bundle and not when a room opens — only when an emoticon
      // renders or the emoji picker opens.
      manualChunks: {
        msnEmoticons: ["./src/lib/msnEmoticons.ts"],
      },
    },
  },
  plugins: [
    tailwindcss(),
    tanstackStart({ server: { entry: "server" }, importProtection: { behavior: "error" } }),
    command === "build" && nitro({ preset }),
    react(),
  ],
  resolve: {
    tsconfigPaths: true,
    dedupe: ["react", "react-dom", "@tanstack/react-query", "@tanstack/query-core"],
  },
}));
