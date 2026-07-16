import { defineConfig } from "vite";
import vue from "@vitejs/plugin-vue";
import AutoImport from "unplugin-auto-import/vite";
import Components from "unplugin-vue-components/vite";
import { ElementPlusResolver } from "unplugin-vue-components/resolvers";
import { resolve } from "path";

export default defineConfig({
  plugins: [
    vue(),
    // Element Plus 按需自动引入（NF-5：UI 框架）。未安装时这两个插件会被忽略式跳过，
    // 但 V3 入口已显式 app.use(ElementPlus) 全量注册，不影响功能。
    AutoImport({ resolvers: [ElementPlusResolver()] }),
    Components({ resolvers: [ElementPlusResolver()] }),
  ],
  resolve: { alias: { "@": resolve(import.meta.dirname, "src") } },
  optimizeDeps: { include: ["monaco-editor"] },
  worker: { format: "es" },
  root: __dirname,
  server: {
    port: 1421,
    strictPort: true,
    host: "0.0.0.0",
    allowedHosts: true,
    proxy: {
      "/api": { target: "http://localhost:3001", changeOrigin: true },
      "/ws":  { target: "ws://localhost:3001", ws: true },
    },
  },
  build: {
    target: "esnext",
    outDir: "dist",
    emptyOutDir: true,
    rollupOptions: {
      input: {
        main: resolve(__dirname, "index.html"),
        mainV2: resolve(__dirname, "index-v2.html"),
        mainV3: resolve(__dirname, "index-v3.html"),
      },
    },
  },
});
