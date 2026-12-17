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
  },
  server: {
    allowedHosts: [".e2b.app"],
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
