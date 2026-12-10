import { defineConfig } from "vite";
import vue from "@vitejs/plugin-vue";
import AutoImport from "unplugin-auto-import/vite";
import Components from "unplugin-vue-components/vite";
import { ElementPlusResolver } from "unplugin-vue-components/resolvers";
import { resolve } from "path";
import { readFile } from "node:fs/promises";

/**
 * monaco-editor 内部的 marked.js 等文件带 `//# sourceMappingURL=*.umd.js.map` 注释，
 * 但对应 .map 文件在 npm 包里根本不存在。Vite 转换这些文件时会去读该 map → ENOENT，
 * 报 "Failed to load source map"（被 logger.warn 吞掉，非致命、不影响运行，但会刷屏）。
 * 注意：Vite 5.4 的 server.sourcemapIgnoreList 只在「已读到 map」之后生效，挡不住本次读取，
 * 因此用 pre-load 钩子在 Vite 读 map 之前剥掉该注释，使其找不到 map 注释、不再尝试读取。
 */
function stripMonacoSourceMapComment() {
  const clean = (code) => code.replace(/\/\/[#@]\s*sourceMappingURL=[^\n]*\n?/g, "");
  const isMonacoJs = (id) => id.includes("monaco-editor") && /\.(m?js)(\?|$)/.test(id);
  return {
    name: "strip-monaco-sourcemap-comment",
    enforce: "pre",
    async load(id) {
      // #1210：id 可能带 query（?v=xxx），旧 endsWith(".js") 会漏掉 → 用正则允许 query
      if (!isMonacoJs(id)) return null;
      try {
        const code = await readFile(id.split("?")[0], "utf-8");
        if (!code.includes("sourceMappingURL")) return null; // 无注释不拦截，走默认读取
        return clean(code);
      } catch {
        return null;
      }
    },
    // #1210：transform 兜底——即使 load 因缓存/时序没拦住，这里再剥一次，双保险
    transform(code, id) {
      if (!isMonacoJs(id) || !code.includes("sourceMappingURL")) return null;
      return clean(code);
    },
  };
}

export default defineConfig({
  plugins: [
    vue(),
    // Element Plus 按需自动引入（NF-5：UI 框架）。未安装时这两个插件会被忽略式跳过，
    // 但 V3 入口已显式 app.use(ElementPlus) 全量注册，不影响功能。
    AutoImport({ resolvers: [ElementPlusResolver()] }),
    Components({ resolvers: [ElementPlusResolver()] }),
    // 消除 monaco-editor 缺失 source map 引发的 "Failed to load source map" 噪声（见上方函数注释）
    stripMonacoSourceMapComment(),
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
      },
    },
  },
});
