// 创建时间：2026-11-10 01:41:03 · #216 墨坊桌面端主进程：单实例/窗口/托盘/IPC/后端托管
import { app, BrowserWindow, dialog, ipcMain, Menu, nativeImage, nativeTheme, Notification, shell, Tray } from "electron";
import type { WebContents } from "electron";
import path from "node:path";
import { startServer, type ServerHandle } from "./server-host";
import { initUpdater, checkForUpdatesInteractive } from "./updater";
import { loadWindowState, saveWindowState, type WindowState } from "./window-state";
import { loadWindowBehavior, saveWindowBehavior, type WindowBehavior } from "./window-behavior";
import { ensureDataDirConfigured, migrateDataDirDesktop, type DesktopMigrationParams } from "./data-dir-config";
import {
  desktopThemeState,
  loadPersistedTheme,
  normalizeThemeSource,
  windowThemeColors,
  type DesktopThemeState,
  type ThemeSource,
} from "./theme";
import {
  destroyPetOnQuit,
  getPetState,
  hidePet,
  movePetBy,
  restorePetOnBoot,
  setPetClickThrough,
  setPetEnabled,
  setPetStateChangeListener,
  showPet,
} from "./pet-window";

/** 开发模式前端地址（concurrently 脚本注入）；设置后主进程不启动后端，直接加载 vite dev server。 */
const DEV_URL = process.env.MOFORGE_DEV_URL || "";

let win: BrowserWindow | null = null;
let tray: Tray | null = null;
let server: ServerHandle | null = null;
let isQuitting = false;
let themeSource: ThemeSource = "system";

/**
 * #226 退出看门狗（墨桥 E-07）：before-quit 后 20s 仍未退完就强制 app.exit(0)。
 * 背景：托盘的 utilityProcess/fork 子进程若在退出时卡住，Electron 会一直吊在后台，
 * 用户看到「点了退出没反应」，下次启动还会撞单实例锁。看门狗是最后一道兜底，
 * 且退出路径只做清理（窗口几何），不做任何业务写配置 —— 避免把「退出」当成「移除」。
 */
const QUIT_WATCHDOG_MS = 20_000;
let quitWatchdog: NodeJS.Timeout | null = null;

function armQuitWatchdog(): void {
  if (quitWatchdog) return;
  quitWatchdog = setTimeout(() => {
    console.warn(`[moforge] 退出超过 ${QUIT_WATCHDOG_MS}ms 未完成，强制结束`);
    app.exit(0);
  }, QUIT_WATCHDOG_MS);
  quitWatchdog.unref?.();
}

/** 资源根目录：打包态为 resources/app（asar:false），开发态为包根。 */
function assetRoot(): string {
  return app.isPackaged ? path.join(process.resourcesPath, "app") : path.resolve(__dirname, "..");
}

function iconPath(): string {
  return path.join(assetRoot(), "resources", "icon.ico");
}

/* ==================== #226 外链安全四道闸（墨桥 E-09） ====================
 * 风险：Electron 窗口承载应用自身内容时，渲染层任何 <a target="_blank"> / window.open
 * 若未被拦截，Electron 会真的新开一个应用窗口（无菜单、无 preload、可被导航到任意地址）。
 * 本应用聊天正文的 markdown 链接（utils/markdown.ts 给 http(s)/mailto 注入 target=_blank）
 * 和状态栏文档入口都属这一类，**必然会被点击**，因此必须拦截。
 * 四道闸：① 新窗口一律 deny；② will-navigate 跨源一律 preventDefault；
 * ③ 外链只经 shell.openExternal 交系统浏览器；④ 协议白名单限定 http/https/mailto。
 */

/** 允许唤起系统浏览器的协议：其余（file:/javascript:/data:/自定义 scheme）一律拒绝。 */
const EXTERNAL_PROTOCOLS = new Set(["http:", "https:", "mailto:"]);

/** 本应用自身的 origin（dev 为 vite 地址、打包为 127.0.0.1:port），站内导航只放行它。 */
let appOrigin = "";

function originOf(url: string): string {
  try {
    return new URL(url).origin;
  } catch {
    return "";
  }
}

/** 外链唯一出口：过白名单后交系统浏览器；失败只记日志，绝不回落到应用内开窗。 */
function openExternal(rawUrl: string): boolean {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    console.warn(`[moforge] 已拒绝无法解析的外链：${rawUrl}`);
    return false;
  }
  if (!EXTERNAL_PROTOCOLS.has(url.protocol)) {
    console.warn(`[moforge] 已拒绝非白名单协议的外链（${url.protocol}）：${rawUrl}`);
    return false;
  }
  void shell.openExternal(url.toString());
  return true;
}

/** 给任意 WebContents 装上导航门禁（新建窗口也会走这里，避免以后漏挂）。 */
function guardWebContents(contents: WebContents): void {
  contents.setWindowOpenHandler(({ url }) => {
    openExternal(url);
    return { action: "deny" };
  });
  // #237 修正：单挂 will-navigate 覆盖不到 302 重定向与 iframe 内跨源导航，
  // 补 will-redirect / will-frame-navigate 做纵深防御（Electron 33 均支持）。
  // 三者可能对同一次跨源跳转重复触发，用 defaultPrevented 去重，避免外链被打开两次。
  const guardNav = (event: { preventDefault(): void; defaultPrevented: boolean }, url: string) => {
    if (event.defaultPrevented) return; // 已被前一个 handler 拦截
    if (appOrigin && originOf(url) === appOrigin) return; // 同源路由放行
    event.preventDefault();
    openExternal(url); // 跨源跳转按外链处理，不把应用窗口带走
  };
  contents.on("will-navigate", guardNav);
  contents.on("will-redirect", guardNav);
  // will-frame-navigate 签名不同：url 在 details.url 里，只有一个参数
  contents.on("will-frame-navigate", (details) => {
    guardNav(details, details.url);
  });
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
    backgroundColor: windowThemeColors(
      nativeTheme.shouldUseDarkColors ? "dark" : "light",
    ).backgroundColor,
    title: "墨坊 MoForge",
    icon: iconPath(),
    // 标题栏并入应用第一行（对齐墨桥）：隐藏系统标题栏，原生最小化/最大化/关闭
    // 画在右上角，网页顶部区域（StatusBar / sidebar-brand）延伸到该行。
    // height 与渲染层顶栏高度对齐；颜色随主题由 applyWindowTheme 同步。
    titleBarStyle: "hidden",
    titleBarOverlay: (() => {
      // 显式映射：Electron 认 color/symbolColor，主题函数返回的是 titleBarOverlayColor，
      // 直接展开会丢掉 color 导致初始 overlay 用系统默认色（深色主题下闪白条）。
      const c = windowThemeColors(nativeTheme.shouldUseDarkColors ? "dark" : "light");
      return { color: c.titleBarOverlayColor, symbolColor: c.symbolColor, height: 40 };
    })(),
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  if (state.maximized) win.maximize();
  applyWindowTheme();
  // #242：不再在 ready-to-show 立即显示——那一刻只是 HTML 首帧，Vue 应用尚未挂载，
  // 用户看到的是纯背景色空白窗（dev 冷启动 Vite optimizeDeps 期间可达 10 秒）。
  // 改为前端 app.mount() 后经 IPC appReady 通知才显示；3 秒兜底防前端异常时窗口永不出现。
  let shown = false;
  const showOnce = () => {
    if (shown || !win || win.isDestroyed()) return;
    shown = true;
    win.show();
    win.focus();
  };
  ipcMain.once("desktop:app-ready", showOnce);
  setTimeout(showOnce, 3000);

  // #283 关窗行为可配置（~/.moforge/window-behavior.json）：
  //  closeToTray=true（默认，沿用历史）——缩托盘、agent 后台继续跑，托盘「退出」才真正结束；
  //  closeToTray=false——点 × 直接真正退出整个软件（桌宠同进程一并清理），符合「关闭就该结束」。
  win.on("close", (e) => {
    if (!win) return;
    saveWindowState(win);
    if (isQuitting) return; // 真正的退出路径（before-quit 已置位），放行关闭
    if (loadWindowBehavior().closeToTray) {
      e.preventDefault();
      win.hide();
    } else {
      isQuitting = true;
      app.quit(); // 触发 before-quit 清理子进程 + 看门狗；本次 close 不再 preventDefault，自然关闭
    }
  });

  // 开发态 F12 打开开发者工具（生产隐藏菜单，不暴露）。
  if (!app.isPackaged) {
    win.webContents.on("before-input-event", (_e, input) => {
      if (input.key === "F12" && input.type === "keyDown") win?.webContents.toggleDevTools();
    });
  }
}

/**
 * #229 品牌视觉规范 §5：托盘必须用**透明底线条版**，且日/夜随系统主题切换。
 * 旧实现把含底的 icon.ico 直接塞进托盘（小尺寸糊成一团彩色块），且主题切换不重建。
 */
function trayIcon(): Electron.NativeImage {
  const name = nativeTheme.shouldUseDarkColors ? "tray-night.png" : "tray-day.png";
  const image = nativeImage.createFromPath(path.join(assetRoot(), "resources", name));
  if (!image.isEmpty()) return image;
  // 资源缺失兜底：退回应用图标，至少托盘不空
  return nativeImage.createFromPath(iconPath());
}

function currentThemeState(): DesktopThemeState {
  return desktopThemeState(nativeTheme.themeSource, nativeTheme.shouldUseDarkColors);
}

function applyWindowTheme(): void {
  if (!win || win.isDestroyed()) return;
  const colors = windowThemeColors(currentThemeState().effective);
  win.setBackgroundColor(colors.backgroundColor);
  // 标题栏已并入应用首行（titleBarOverlay）：主题切换时同步原生按钮区配色，
  // 否则深色/浅色切换后按钮区仍是旧色块。Windows 下 setTitleBarOverlay 可用；
  // 个别平台/版本不支持时静默降级，不影响主题本身。
  try {
    win.setTitleBarOverlay({
      color: colors.titleBarOverlayColor,
      symbolColor: colors.symbolColor,
      height: 40,
    });
  } catch {
    /* 平台不支持 overlay 时忽略，窗口背景色已同步 */
  }
}

function broadcastTheme(): void {
  if (!win || win.isDestroyed()) return;
  win.webContents.send("desktop:theme-changed", currentThemeState());
}

function setNativeTheme(source: ThemeSource): DesktopThemeState {
  themeSource = normalizeThemeSource(source) ?? "system";
  nativeTheme.themeSource = themeSource;
  applyWindowTheme();
  applyTrayIcon();
  broadcastTheme();
  return currentThemeState();
}

function onNativeThemeUpdated(): void {
  applyWindowTheme();
  applyTrayIcon();
  broadcastTheme();
}

function applyTrayIcon(): void {
  if (tray && !tray.isDestroyed()) tray.setImage(trayIcon());
}

function createTray(): void {
  tray = new Tray(trayIcon());
  tray.setToolTip("墨坊 MoForge");
  tray.on("click", showWindow);
  rebuildTrayMenu();
}

/** 托盘菜单可重建：桌宠开关/显隐变化时由 pet 状态监听器触发（enabled=false 时不渲染桌宠项）。 */
function rebuildTrayMenu(): void {
  if (!tray) return;
  const pet = getPetState();
  const items: Electron.MenuItemConstructorOptions[] = [
    { label: "显示墨坊", click: showWindow },
    { label: "检查更新", click: () => checkForUpdatesInteractive() },
  ];
  if (pet.enabled) {
    items.push({
      label: pet.visible ? "隐身墨滴仔" : "显示墨滴仔",
      click: () => (pet.visible ? hidePet() : showPet()),
    });
  }
  items.push(
    { type: "separator" },
    {
      label: "退出",
      click: () => {
        isQuitting = true;
        app.quit();
      },
    },
  );
  tray.setContextMenu(Menu.buildFromTemplate(items));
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
  // v3 §14.4：桌面端迁移由主进程执行；必须先停后端，否则 sessions.db 仍被持有。
  ipcMain.handle("desktop:migrate-data-dir", async (_e, params: DesktopMigrationParams) => {
    if (server) {
      server.kill();
      server = null;
      // 给子进程一点时间释放 SQLite 句柄（Windows 上必须等真正退出）
      await new Promise((resolve) => setTimeout(resolve, 800));
    }
    const result = migrateDataDirDesktop(params, (step) => {
      win?.webContents.send("desktop:migration-progress", step);
    });
    if (result.ok) {
      isQuitting = true;
      app.relaunch();
      setTimeout(() => app.exit(0), 300);
    }
    return result;
  });
  // #220 系统通知：按「仅后台」设置决定前台是否打扰；点击拉起窗口并导航到对应会话
  ipcMain.on("desktop:notify", (_e, payload: { title: string; body: string; sessionId: string; onlyWhenBackground: boolean }) => {
    if (!win) return;
    if (payload.onlyWhenBackground && win.isVisible() && win.isFocused()) return;
    const n = new Notification({ title: payload.title || "墨坊", body: payload.body || "" });
    n.on("click", () => {
      showWindow();
      if (payload.sessionId) win?.webContents.send("desktop:navigate-session", payload.sessionId);
    });
    n.show();
  });
  ipcMain.handle("desktop:get-app-version", () => app.getVersion());
  // #283 关窗行为：默认缩托盘，设置页可改成「点 × 真正退出」。
  ipcMain.handle("desktop:get-close-behavior", () => loadWindowBehavior());
  ipcMain.handle("desktop:set-close-behavior", (_e, behavior: unknown) => {
    // 入参一律视为不可信：只认显式布尔，缺省/异常回退 true（缩托盘，安全侧）。
    const raw = behavior as { closeToTray?: unknown } | null | undefined;
    const next: WindowBehavior = { closeToTray: typeof raw?.closeToTray === "boolean" ? raw.closeToTray : true };
    saveWindowBehavior(next);
    return next;
  });
  ipcMain.handle("desktop:theme-get-state", () => currentThemeState());
  ipcMain.handle("desktop:theme-set", (_event, source: unknown) => {
    const normalized = normalizeThemeSource(source);
    return setNativeTheme(normalized ?? "system");
  });

  /* ==================== 桌宠「墨滴仔」 ====================
   * 状态归 pet-window.ts（持久化 ~/.moforge/pet.json），这里只做入参校验与转发。
   * 来自渲染层的数值一律 typeof 校验后再用（同 #220 对 notify payload 的防御姿态）。 */
  ipcMain.handle("desktop:pet-get-state", () => {
    const s = getPetState();
    return { enabled: s.enabled, visible: s.visible };
  });
  ipcMain.handle("desktop:pet-set-enabled", (_e, enabled: unknown) => {
    setPetEnabled(enabled === true);
  });
  ipcMain.handle("desktop:pet-set-visible", (_e, visible: unknown) => {
    if (visible === true) showPet();
    else hidePet();
  });
  ipcMain.on("desktop:pet-move-by", (_e, dx: unknown, dy: unknown) => {
    // #278：typeof NaN === "number"，必须用 Number.isFinite 才挡得住非法坐标。
    if (!Number.isFinite(dx) || !Number.isFinite(dy)) return;
    try {
      movePetBy(dx as number, dy as number);
    } catch (err) {
      // #278 兜底：桌宠是装饰性功能，native setPosition 偶发抛错不该弹「主进程未捕获异常」红框。
      console.warn("[moforge] 桌宠移动被跳过：", err);
    }
  });
  ipcMain.on("desktop:pet-hide", () => hidePet());
  ipcMain.on("desktop:pet-click-through", (_e, clickThrough: unknown) => {
    setPetClickThrough(clickThrough === true);
  });
}

async function bootstrap(): Promise<void> {
  app.setAppUserModelId("com.moforge.desktop");
  Menu.setApplicationMenu(null);
  // 统一在创建入口挂门禁：主窗口 / 将来任何新 WebContents 都逃不掉（只挂一次，避免重复 openExternal）
  app.on("web-contents-created", (_e, contents) => guardWebContents(contents));
  // 首屏前恢复用户三态选择；运行中由 nativeTheme.updated 同步窗口/托盘/渲染层。
  setNativeTheme(loadPersistedTheme(app.getPath("home")));
  nativeTheme.on("updated", onNativeThemeUpdated);
  // v3 §14.1/§14.4：必须在 createWindow 与 fork 后端之前完成；DEV_URL 分支也覆盖。
  // 后端子进程继承 process.env，core 的 DATA_DIR 在 import 时固化，晚一步就不生效。
  try {
    const dataDir = ensureDataDirConfigured();
    console.log(`[moforge] 数据目录：${dataDir}`);
  } catch (err) {
    dialog.showErrorBox("墨坊启动失败", `数据目录配置失败：${String(err)}`);
    isQuitting = true;
    app.quit();
    return;
  }
  createWindow();
  createTray();
  registerIpc();
  initUpdater();
  // 桌宠：状态变化重建托盘菜单；按 ~/.moforge/pet.json 恢复（默认关闭 → 装完桌面干净）
  setPetStateChangeListener(rebuildTrayMenu);
  restorePetOnBoot();

  if (DEV_URL) {
    appOrigin = originOf(DEV_URL);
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
    // 先定 origin 再加载：页面首屏就可能触发导航，晚了会误拦同源路由
    appOrigin = `http://127.0.0.1:${server.port}`;
    await loadWithRetry(`${appOrigin}/`);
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
    destroyPetOnQuit();
    armQuitWatchdog();
    server?.kill();
  });
  // 兜底清理：will-quit 时再杀一次（幂等），确保后端子进程不会变成孤儿进程。
  // 故意不在这里 clear 看门狗：若子进程延迟退出，看门狗是最后一道保险；它是 unref 过的，
  // 正常退出时不会拖住事件循环。
  app.on("will-quit", () => {
    server?.kill();
    server = null;
  });
  // 缩托盘模式下窗口只是 hide；真正 quit 路径才退出，避免托盘常驻时误退。
  app.on("window-all-closed", () => {
    if (isQuitting) app.quit();
  });
  app.whenReady().then(bootstrap);
}