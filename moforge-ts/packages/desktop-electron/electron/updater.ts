// 创建时间：2026-11-10 01:41:03 · #216 自动更新：electron-updater generic provider，feedUrl 预留（~/.moforge/desktop-update.json）
import { app, dialog, Notification } from "electron";
import { autoUpdater } from "electron-updater";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

/** 更新配置文件：{ "feedUrl": "https://你的发布地址/updates/" }。预留为空 = 跳过检查。 */
const CONFIG_PATH = path.join(os.homedir(), ".moforge", "desktop-update.json");

/** 手动「检查更新」时为 true，用于决定是否弹「已是最新」等交互反馈。 */
let interactive = false;

function readFeedUrl(): string {
  try {
    const raw = fs.readFileSync(CONFIG_PATH, "utf8");
    const cfg = JSON.parse(raw) as { feedUrl?: string };
    return typeof cfg.feedUrl === "string" ? cfg.feedUrl.trim() : "";
  } catch {
    return "";
  }
}

function notify(title: string, body: string): void {
  const n = new Notification({ title, body });
  n.show();
}

function applyFeed(): boolean {
  const feed = readFeedUrl();
  if (!feed) return false;
  autoUpdater.setFeedURL({ provider: "generic", url: feed });
  return true;
}

/** 启动时初始化：仅打包态生效；feedUrl 已配置则静默检查，未配置则日志说明并跳过。 */
export function initUpdater(): void {
  if (!app.isPackaged) return;
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;

  autoUpdater.on("update-available", (info) => {
    notify("墨坊发现新版本", `版本 ${info.version} 正在后台下载…`);
  });
  autoUpdater.on("update-not-available", () => {
    if (interactive) {
      interactive = false;
      dialog.showMessageBox({ type: "info", message: "已是最新版本", buttons: ["确定"] });
    }
  });
  autoUpdater.on("error", (err) => {
    console.error("[updater] 检查更新失败", err);
    if (interactive) {
      interactive = false;
      dialog.showMessageBox({ type: "error", message: "检查更新失败", detail: String(err), buttons: ["确定"] });
    }
  });
  autoUpdater.on("update-downloaded", (info) => {
    dialog
      .showMessageBox({
        type: "info",
        message: `新版本 ${info.version} 已下载完成`,
        detail: "重启后自动安装。也可稍后从托盘退出时安装。",
        buttons: ["立即重启安装", "稍后"],
        defaultId: 0,
        cancelId: 1,
      })
      .then((r) => {
        if (r.response === 0) autoUpdater.quitAndInstall();
      });
  });

  if (applyFeed()) {
    autoUpdater.checkForUpdates().catch((err) => console.error("[updater] 启动检查失败", err));
  } else {
    console.info("[updater] 更新地址未配置（~/.moforge/desktop-update.json 的 feedUrl 为空），跳过自动检查。");
  }
}

/** 托盘「检查更新」入口：未配置地址时明确提示，开发态不检查。 */
export function checkForUpdatesInteractive(): void {
  if (!app.isPackaged) {
    dialog.showMessageBox({ type: "info", message: "开发模式不检查更新", buttons: ["确定"] });
    return;
  }
  if (!applyFeed()) {
    dialog.showMessageBox({
      type: "info",
      message: "更新地址尚未配置",
      detail: `请在 ${CONFIG_PATH} 中填入 feedUrl（指向托管 latest.yml 与安装包的目录）后重试。`,
      buttons: ["确定"],
    });
    return;
  }
  interactive = true;
  autoUpdater.checkForUpdates().catch((err) => {
    interactive = false;
    dialog.showMessageBox({ type: "error", message: "检查更新失败", detail: String(err), buttons: ["确定"] });
  });
}