import { defineConfig } from "vite";
import vue from "@vitejs/plugin-vue";
import { resolve } from "path";
import fs from "fs";

export default defineConfig({
  plugins: [
    vue(),
    {
      name: "serve-v2-index",
      configureServer(server) {
        server.middlewares.use((req, _res, next) => {
          if (req.url === "/") {
            req.url = "/index-v2.html";
          }
          next();
        });
      },
    },
  ],
  resolve: { alias: { "@": resolve(__dirname, "src") } },
  optimizeDeps: { include: ["monaco-editor"] },
  worker: { format: "es" },
  root: __dirname,
  build: {
    rollupOptions: {
      input: {
        main: resolve(__dirname, "index-v2.html"),
      },
    },
  },
  server: {
    port: 1422,
    strictPort: false,
    host: "0.0.0.0",
    allowedHosts: ["localhost", "127.0.0.1", ".monkeycode-ai.online"],
    proxy: {
      "/api": { target: "http://localhost:3001", changeOrigin: true },
      "/ws": { target: "ws://localhost:3001", ws: true },
    },
  },
});
