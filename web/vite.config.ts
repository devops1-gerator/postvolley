import path from "node:path";
import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

// Builds straight into ../public, which Express serves. `npm run dev` proxies the API to the poster.
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "");
  const backendUrl = env.REACT_APP_BACKEND_URL || process.env.REACT_APP_BACKEND_URL || "";
  return {
    plugins: [react(), tailwindcss()],
    define: { "process.env.REACT_APP_BACKEND_URL": JSON.stringify(backendUrl) },
    resolve: { alias: { "@": path.resolve(__dirname, "src") } },
    build: { outDir: "../public", emptyOutDir: true },
    server: { port: 5177, proxy: { "/api": "http://localhost:4177", "/health": "http://localhost:4177" } },
  };
});
