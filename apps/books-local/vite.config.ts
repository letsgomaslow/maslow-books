import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const apiPort = process.env.BOOKS_PORT ?? "5180";

/**
 * Client dev server on localhost:5173. `/api` is proxied to the local API on 127.0.0.1; the proxy keeps
 * `Host: localhost:5173` (no changeOrigin), which the API's loopback guard accepts.
 */
export default defineConfig({
  root: import.meta.dirname,
  plugins: [react()],
  resolve: { dedupe: ["react", "react-dom", "react-router", "@tanstack/react-query"] },
  server: {
    host: "localhost",
    port: 5173,
    strictPort: true,
    proxy: { "/api": { target: `http://127.0.0.1:${apiPort}` } },
  },
  build: { outDir: "dist", emptyOutDir: true },
});
