// 创建时间：2026-11-10 01:46:55 · #216 打包 staging：合并生产依赖 → npm install → 复制产物 → electron-rebuild
// 绕开 pnpm 符号链接 node_modules 不被 electron-builder 可靠支持的问题。
import fs from "node:fs";
import path from "node:path";
import { execSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PKG = path.resolve(__dirname, ".."); // desktop-electron
const TS_ROOT = path.resolve(PKG, "..", ".."); // ai-coding-tool-ts
const STAGE = path.join(PKG, ".stage");

function copyDir(src, dest) {
  if (!fs.existsSync(src)) throw new Error(`缺少构建产物：${src}（请先 pnpm build）`);
  fs.cpSync(src, dest, { recursive: true });
}

// 1. 清理并建立 staging
fs.rmSync(STAGE, { recursive: true, force: true });
fs.mkdirSync(STAGE, { recursive: true });

// 2. 合并生产依赖：core 依赖 + server 依赖 + electron-updater（@ai-tool/core 改为手动复制）
const corePkg = JSON.parse(fs.readFileSync(path.join(TS_ROOT, "packages/core/package.json"), "utf8"));
const serverPkg = JSON.parse(fs.readFileSync(path.join(TS_ROOT, "packages/web/server/package.json"), "utf8"));
const webPkg = JSON.parse(fs.readFileSync(path.join(TS_ROOT, "packages/web/package.json"), "utf8"));
const selfPkg = JSON.parse(fs.readFileSync(path.join(PKG, "package.json"), "utf8"));
// server 运行时导入 kernel；依赖声明在 web 包。staging 深一层，必须重解析 file: 路径，
// 否则安装后的 server 仍按裸模块解析，但 node_modules 里没有 kernel。
const kernelDependency = webPkg.dependencies?.["@mofamily/kernel"];
if (typeof kernelDependency !== "string" || !kernelDependency.startsWith("file:")) {
  throw new Error("web/package.json 缺少 @mofamily/kernel 的 file: 依赖，拒绝生成不完整桌面包");
}
const kernelDir = path.resolve(TS_ROOT, "packages/web", kernelDependency.slice("file:".length));
const deps = {
  ...corePkg.dependencies,
  ...serverPkg.dependencies,
  "@mofamily/kernel": pathToFileURL(kernelDir).href,
  "electron-updater": selfPkg.dependencies["electron-updater"],
};
delete deps["@ai-tool/core"];
const stagePkg = {
  name: "mofang-desktop",
  version: selfPkg.version,
  private: true,
  main: "dist-electron/main.js",
  dependencies: deps,
};
fs.writeFileSync(path.join(STAGE, "package.json"), JSON.stringify(stagePkg, null, 2));

// 3. 独立 npm install（平铺 node_modules，无符号链接）
console.log("[stage] npm install --omit=dev ...");
execSync("npm install --omit=dev --no-audit --no-fund", { cwd: STAGE, stdio: "inherit" });

// 4. 复制构建产物
console.log("[stage] 复制 core / server / renderer / 主进程 / 图标 ...");
const coreDest = path.join(STAGE, "node_modules", "@ai-tool", "core");
fs.mkdirSync(coreDest, { recursive: true });
copyDir(path.join(TS_ROOT, "packages/core/dist"), path.join(coreDest, "dist"));
fs.copyFileSync(path.join(TS_ROOT, "packages/core/package.json"), path.join(coreDest, "package.json"));

copyDir(path.join(TS_ROOT, "packages/web/server/dist"), path.join(STAGE, "server"));
// #231/P02：目录选择用的 PowerShell 脚本必须随包携带，否则安装包里「系统选择」会失效
copyDir(path.join(TS_ROOT, "packages/web/server/scripts"), path.join(STAGE, "server", "scripts"));
// server 为 ESM：独立 package.json 声明 type，避免继承 staging 的 CJS 默认
fs.writeFileSync(
  path.join(STAGE, "server", "package.json"),
  JSON.stringify({ name: "mofang-server", version: "0.1.0", private: true, type: "module" }, null, 2),
);

copyDir(path.join(PKG, "element/dist"), path.join(STAGE, "renderer"));
copyDir(path.join(PKG, "dist-electron"), path.join(STAGE, "dist-electron"));
copyDir(path.join(PKG, "resources"), path.join(STAGE, "resources"));
// 桌宠「墨滴仔」窗口页（pet-window.ts 以 pet/index.html loadFile 加载）
copyDir(path.join(PKG, "pet"), path.join(STAGE, "pet"));

// 5. 按 Electron ABI 重编原生模块（better-sqlite3 / tree-sitter / @zvec/zvec）
const electronVersion = JSON.parse(
  fs.readFileSync(path.join(PKG, "node_modules/electron/package.json"), "utf8"),
).version;
console.log(`[stage] electron-rebuild (Electron ${electronVersion}) ...`);
execSync(`npx @electron/rebuild -v ${electronVersion} -m "${STAGE}" --force`, { cwd: PKG, stdio: "inherit" });

console.log("[stage] 完成，可执行 electron-builder。");