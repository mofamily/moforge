// 创建时间：2026-12-04 17:20:00 · #283 主窗口关闭行为持久化：~/.moforge/window-behavior.json
// 设计：与 pet.json / desktop-window.json 同构的桌面壳层本地配置，主进程即时读写；
// 不进 core AppConfig / 服务端 settings 管线 —— 那是 agent 运行时配置，关窗行为属壳层。
// 墨桥参考（踩坑手册 E-07）：退出路径只清理、不写业务配置；20s 看门狗兜底已由 main.ts 实现。
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export interface WindowBehavior {
  /**
   * 点主窗口 × 时是否缩到托盘（agent 后台继续跑）。
   * 默认 true = 沿用历史习惯（关窗缩托盘）；设为 false 则点 × 真正退出整个软件（含桌宠同进程）。
   */
  closeToTray: boolean;
}

const STATE_PATH = path.join(os.homedir(), ".moforge", "window-behavior.json");
const DEFAULT: WindowBehavior = { closeToTray: true };

export function loadWindowBehavior(): WindowBehavior {
  try {
    const raw = JSON.parse(fs.readFileSync(STATE_PATH, "utf8")) as Partial<WindowBehavior>;
    return { closeToTray: raw.closeToTray !== false };
  } catch {
    return { ...DEFAULT };
  }
}

export function saveWindowBehavior(behavior: WindowBehavior): void {
  try {
    fs.mkdirSync(path.dirname(STATE_PATH), { recursive: true });
    fs.writeFileSync(STATE_PATH, JSON.stringify(behavior, null, 2));
  } catch {
    // 非致命：配置保存失败不影响运行（下次启动回退默认值）
  }
}
