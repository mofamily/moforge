// 创建时间：2026-11-10 01:41:03 · #216 element 套 Vite 配置：别名复用 web/src（不复制组件），dev 1422 代理后端 3101
import { defineConfig } from "vite";
import vue from "@vitejs/plugin-vue";
import AutoImport from "unplugin-auto-import/vite";
import Components from "unplugin-vue-components/vite";
import { ElementPlusResolver } from "unplugin-vue-components/resolvers";
import { resolve } from "path";
import { readFile } from "node:fs/promises";

const WEB_SRC = resolve(__dirname, "..", "..", "web", "src");

/**
 * 与 web 同款：monaco-editor 内部 sourceMappingURL 指向不存在的 .map，Vite 读取报 ENOENT 刷屏。
 * pre-load 钩子剥掉该注释（详见 web/vite.config.mjs 说明）。
 */
function stripMonacoSourceMapComment() {
  return {
    name: "strip-monaco-sourcemap-comment",
    enforce: "pre" as const,
    async load(id: string) {
      if (!id.includes("monaco-editor") || !id.endsWith(".js")) return null;
      try {
        const code = await readFile(id, "utf-8");
        if (!code.includes("sourceMappingURL")) return null;
        return code.replace(/\/\/[#@]\s*sourceMappingURL=[^\n]*\n?/g, "");
      } catch {
        return null;
      }
    },
  };
}

export default defineConfig({
  plugins: [
    vue(),
    AutoImport({ resolvers: [ElementPlusResolver()] }),
    Components({ resolvers: [ElementPlusResolver()] }),
    stripMonacoSourceMapComment(),
  ],
  resolve: {
    alias: { "@": WEB_SRC },
    // 跨包复用 web/src 时强制单实例，避免两份 Vue/Pinia 运行时导致注入失败
    dedupe: [
      "vue",
      "pinia",
      "element-plus",
      "@element-plus/icons-vue",
      "monaco-editor",
      "markdown-it",
      "github-markdown-css",
      "dayjs",
      "docx-preview",
      "x-data-spreadsheet",
    ],
  },
  optimizeDeps: {
    include: ["vue", "pinia", "element-plus", "dayjs"],
    exclude: ["monaco-editor"],
  },
  worker: { format: "es" },
  root: __dirname,
  server: {
    port: 1422,
    strictPort: true,
    host: "127.0.0.1",
    fs: { allow: [resolve(__dirname, "..", "..")] },
    proxy: {
      "/api": { target: "http://127.0.0.1:3101", changeOrigin: true },
      "/ws": { target: "ws://127.0.0.1:3101", ws: true },
    },
  },
  build: {
    target: "esnext",
    outDir: "dist",
    emptyOutDir: true,
    rollupOptions: { input: resolve(__dirname, "index.html") },
  },
});