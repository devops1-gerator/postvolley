import path from "node:path";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

// Builds straight into ../public, which Express serves. `npm run dev` proxies the API to the poster.
export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: { alias: { "@": path.resolve(__dirname, "src") } },
  build: { outDir: "../public", emptyOutDir: true },
  server: { port: 5177, proxy: { "/api": "http://localhost:4177", "/health": "http://localhost:4177" } },
});
