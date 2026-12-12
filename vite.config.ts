import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import { nitro } from "nitro/vite";

// Vercel sets VERCEL=1 during its builds and runs the result as a serverless
// function. Every other target (a VPS, a container, `node .output/server/index.mjs`)
// keeps the plain Node server. Set NITRO_PRESET to override either choice.
const preset = process.env.NITRO_PRESET || (process.env.VERCEL ? "vercel" : "node-server");

export default defineConfig(({ command }) => ({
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
