import { defineConfig } from "vite";
import vue from "@vitejs/plugin-vue";
import { resolve } from "path";

export default defineConfig({
  plugins: [vue()],

  resolve: {
    alias: {
      "@": resolve(__dirname, "src"),
    },
  },

  server: {
    port: 1421,
    strictPort: true,
    host: "0.0.0.0",
    allowedHosts: [".monkeycode-ai.online"],

    proxy: {
      "/api": {
        target: "http://localhost:3001",
        changeOrigin: true,
      },
      "/ws": {
        target: "ws://localhost:3001",
        ws: true,
      },
    },
  },

  build: {
    target: "esnext",
    outDir: "dist",
    emptyOutDir: true,
  },
});
