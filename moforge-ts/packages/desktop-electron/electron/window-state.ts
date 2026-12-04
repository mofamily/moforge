// 创建时间：2026-11-10 01:41:03 · #216 窗口状态持久化：~/.moforge/desktop-window.json（位置/尺寸/最大化）
import type { BrowserWindow } from "electron";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export interface WindowState {
  x?: number;
  y?: number;
  width: number;
  height: number;
  maximized: boolean;
}

const STATE_PATH = path.join(os.homedir(), ".moforge", "desktop-window.json");
const DEFAULT: WindowState = { width: 1280, height: 860, maximized: false };

function isFiniteNumber(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v);
}

export function loadWindowState(): WindowState {
  try {
    const raw = JSON.parse(fs.readFileSync(STATE_PATH, "utf8")) as Partial<WindowState>;
    return {
      x: isFiniteNumber(raw.x) ? raw.x : undefined,
      y: isFiniteNumber(raw.y) ? raw.y : undefined,
      width: isFiniteNumber(raw.width) && raw.width >= 960 ? raw.width : DEFAULT.width,
      height: isFiniteNumber(raw.height) && raw.height >= 640 ? raw.height : DEFAULT.height,
      maximized: raw.maximized === true,
    };
  } catch {
    return { ...DEFAULT };
  }
}

/** 读取当前窗口几何并落盘（最大化时记录最大化前的 restore 边界）。 */
export function saveWindowState(win: BrowserWindow): void {
  try {
    const maximized = win.isMaximized();
    const bounds = maximized ? win.getNormalBounds() : win.getBounds();
    const state: WindowState = {
      x: bounds.x,
      y: bounds.y,
      width: bounds.width,
      height: bounds.height,
      maximized,
    };
    fs.mkdirSync(path.dirname(STATE_PATH), { recursive: true });
    fs.writeFileSync(STATE_PATH, JSON.stringify(state, null, 2));
  } catch {
    // 非致命：状态保存失败不影响运行
  }
}