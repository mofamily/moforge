// 三态主题只负责数据解析与颜色映射；Electron 对象留在 main.ts，便于隔离测试。
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

export type ThemeSource = "dark" | "light" | "system";
export interface DesktopThemeState {
  source: ThemeSource;
  effective: "dark" | "light";
}

export function normalizeThemeSource(value: unknown): ThemeSource | null {
  return value === "dark" || value === "light" || value === "system" ? value : null;
}

export function desktopThemeState(
  source: ThemeSource,
  shouldUseDarkColors: boolean,
): DesktopThemeState {
  return {
    source,
    effective: source === "dark" ? "dark" : source === "light" ? "light" : shouldUseDarkColors ? "dark" : "light",
  };
}

export function windowThemeColors(effective: "dark" | "light"): {
  backgroundColor: string;
  titleBarOverlayColor: string;
  symbolColor: string;
} {
  // #284 审查：overlay 横跨窗口顶部 40px，正好盖住渲染层的 status-bar / sidebar-brand，
  // 这两块用 --bg-secondary（dark #16161e / light #f7f8fa）。overlay 若用 --bg-primary
  // （#1a1b26 / #ffffff）会在顶栏出现一条异色带。两处对齐，symbolColor 对比度仍足够。
  return effective === "dark"
    ? { backgroundColor: "#1a1b26", titleBarOverlayColor: "#16161e", symbolColor: "#ffffff" }
    : { backgroundColor: "#ffffff", titleBarOverlayColor: "#f7f8fa", symbolColor: "#1a1b26" };
}

function persistedConfigPath(home: string, env: NodeJS.ProcessEnv): string {
  const override = (env.MOFORGE_DATA_DIR ?? env.MOFANG_DATA_DIR)?.trim();
  if (override) return path.join(path.resolve(override), "config.json");
  const next = path.join(home, ".moforge");
  const legacyMofang = path.join(home, ".mofang");
  const legacyAiTool = path.join(home, ".ai-coding-tool");
  if (existsSync(path.join(next, "config.json")) || existsSync(path.join(next, "sessions.db"))) return path.join(next, "config.json");
  if (existsSync(path.join(legacyMofang, "config.json")) || existsSync(path.join(legacyMofang, "sessions.db"))) return path.join(legacyMofang, "config.json");
  return existsSync(legacyAiTool) ? path.join(legacyAiTool, "config.json") : path.join(next, "config.json");
}

/** 启动窗口前读取已保存主题，避免首屏先按固定深色渲染；损坏配置安全回退 system。 */
export function loadPersistedTheme(
  home: string,
  env: NodeJS.ProcessEnv = process.env,
  read: (file: string) => string = (file) => readFileSync(file, "utf8"),
): ThemeSource {
  try {
    const document = JSON.parse(read(persistedConfigPath(home, env))) as { theme?: unknown };
    return normalizeThemeSource(document.theme) ?? "system";
  } catch {
    return "system";
  }
}
