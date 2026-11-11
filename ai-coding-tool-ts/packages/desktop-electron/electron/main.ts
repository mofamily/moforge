// 创建时间：2026-11-10 01:41:03 · #216 墨坊桌面端主进程：单实例/窗口/托盘/IPC/后端托管
import { app, BrowserWindow, dialog, ipcMain, Menu, nativeImage, Notification, Tray } from "electron";
import path from "node:path";
import { startServer, type ServerHandle } from "./server-host";
import { initUpdater, checkForUpdatesInteractive } from "./updater";
import { loadWindowState, saveWindowState, type WindowState } from "./window-state";

/** 开发模式前端地址（concurrently 脚本注入）；设置后主进程不启动后端，直接加载 vite dev server。 */
const DEV_URL = process.env.MOFANG_DEV_URL || "";

let win: BrowserWindow | null = null;
let tray: Tray | null = null;
let server: ServerHandle | null = null;
let isQuitting = false;

/** 资源根目录：打包态为 resources/app（asar:false），开发态为包根。 */
function assetRoot(): string {
  return app.isPackaged ? path.join(process.resourcesPath, "app") : path.resolve(__dirname, "..");
}

function iconPath(): string {
  return path.join(assetRoot(), "resources", "icon.ico");
}

function showWindow(): void {
  if (!win) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

/** 加载 URL，失败按 500ms 重试（dev 下等待 vite/后端就绪），最多 60 次。 */
async function loadWithRetry(url: string, attempt = 0): Promise<void> {
  if (!win) return;
  try {
    await win.loadURL(url);
  } catch {
    if (attempt < 60) setTimeout(() => void loadWithRetry(url, attempt + 1), 500);
    else dialog.showErrorBox("墨坊启动失败", `无法加载界面：${url}`);
  }
}

function createWindow(): void {
  const state: WindowState = loadWindowState();
  win = new BrowserWindow({
    width: state.width,
    height: state.height,
    x: state.x,
    y: state.y,
    minWidth: 960,
    minHeight: 640,
    show: false,
    backgroundColor: "#1e1f22",
    title: "墨坊 MoForge",
    icon: iconPath(),
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  if (state.maximized) win.maximize();
  win.once("ready-to-show", () => win?.show());

  // 关闭默认缩托盘（agent 后台继续运行），托盘「退出」才真正结束。
  win.on("close", (e) => {
    if (!win) return;
    saveWindowState(win);
    if (!isQuitting) {
      e.preventDefault();
      win.hide();
    }
  });

  // 开发态 F12 打开开发者工具（生产隐藏菜单，不暴露）。
  if (!app.isPackaged) {
    win.webContents.on("before-input-event", (_e, input) => {
      if (input.key === "F12" && input.type === "keyDown") win?.webContents.toggleDevTools();
    });
  }
}

function createTray(): void {
  const image = nativeImage.createFromPath(iconPath());
  tray = new Tray(image.isEmpty() ? nativeImage.createEmpty() : image);
  tray.setToolTip("墨坊 MoForge");
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: "显示墨坊", click: showWindow },
      { label: "检查更新", click: () => checkForUpdatesInteractive() },
      { type: "separator" },
      {
        label: "退出",
        click: () => {
          isQuitting = true;
          app.quit();
        },
      },
    ]),
  );
  tray.on("click", showWindow);
}

function registerIpc(): void {
  // 原生目录选择（替代 web 的 PowerShell FolderBrowserDialog hack）
  ipcMain.handle("desktop:pick-directory", async () => {
    if (!win) return null;
    const r = await dialog.showOpenDialog(win, {
      title: "选择工作目录",
      properties: ["openDirectory", "createDirectory"],
    });
    return r.canceled || r.filePaths.length === 0 ? null : r.filePaths[0];
  });
  // 本轮完成：窗口不在前台时弹 OS 通知，点击拉起窗口
  ipcMain.on("desktop:notify-run-done", () => {
    if (!win || (win.isVisible() && win.isFocused())) return;
    const n = new Notification({ title: "墨坊", body: "本轮任务已完成" });
    n.on("click", showWindow);
    n.show();
  });
  ipcMain.handle("desktop:get-app-version", () => app.getVersion());
}

async function bootstrap(): Promise<void> {
  app.setAppUserModelId("com.mofang.desktop");
  Menu.setApplicationMenu(null);
  createWindow();
  createTray();
  registerIpc();
  initUpdater();

  if (DEV_URL) {
    await loadWithRetry(DEV_URL);
    return;
  }
  try {
    server = await startServer({
      packaged: app.isPackaged,
      appPath: assetRoot(),
      staticDir: app.isPackaged
        ? path.join(assetRoot(), "renderer")
        : path.resolve(__dirname, "..", "element", "dist"),
      onUnexpectedExit: (code) => {
        if (isQuitting) return;
        dialog.showErrorBox("墨坊后端异常退出", `服务进程退出（code=${code}），应用将关闭。`);
        isQuitting = true;
        app.quit();
      },
    });
    await loadWithRetry(`http://127.0.0.1:${server.port}/`);
  } catch (err) {
    dialog.showErrorBox("墨坊启动失败", `后端服务未能启动：${String(err)}`);
    isQuitting = true;
    app.quit();
  }
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on("second-instance", showWindow);
  app.on("before-quit", () => {
    isQuitting = true;
    if (win) saveWindowState(win);
    server?.kill();
  });
  // 缩托盘模式下窗口只是 hide；真正 quit 路径才退出，避免托盘常驻时误退。
  app.on("window-all-closed", () => {
    if (isQuitting) app.quit();
  });
  app.whenReady().then(bootstrap);
}