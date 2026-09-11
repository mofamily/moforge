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
  // dev 临时：禁用整个 optimizeDeps 会让 element-plus 传递依赖 dayjs 缺 CJS interop 而炸（SyntaxError）。
  // 解法：开启 optimizeDeps 同时把 monaco-editor 排除（之前 4 分钟卡死就是它在拖累），其他 dep 走 esbuild 预打包。
  // monaco 的 ?worker 入口不能放 include（esbuild 会 "cannot be marked as external"），通过 exclude 让它走原始路径。
  optimizeDeps: {
    include: ["vue", "pinia", "element-plus", "dayjs"],
    exclude: ["monaco-editor"],
  },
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
        mainV1: resolve(__dirname, "src/versions/v1/index-v1.html"),
        mainV2: resolve(__dirname, "src/versions/v2/index-v2.html"),
        mainV3: resolve(__dirname, "index-v3.html"),
      },
    },
  },
});
