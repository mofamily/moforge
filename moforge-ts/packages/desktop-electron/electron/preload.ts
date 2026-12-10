// 创建时间：2026-11-10 01:41:03 · #216 安全桥：contextBridge 暴露最小原生能力（sandbox + contextIsolation）
import { contextBridge, ipcRenderer } from "electron";

contextBridge.exposeInMainWorld("moforgeDesktop", {
  isDesktop: true,
  /** #242：应用首屏已挂载完成，通知主进程显示窗口（消除 dev 冷启动期间的空白窗）。 */
  appReady: (): void => ipcRenderer.send("desktop:app-ready"),
  /** 原生目录选择对话框，取消返回 null。 */
  pickDirectory: (): Promise<string | null> => ipcRenderer.invoke("desktop:pick-directory"),
  /** v3 §14.4：数据目录迁移（主进程执行，前端只显示进度）。 */
  migrateDataDir: (params: { sourcePath: string; root: string; perUser: boolean }): Promise<{ ok: boolean; error?: string }> =>
    ipcRenderer.invoke("desktop:migrate-data-dir", params),
  /** 迁移步骤 1~4 由主进程推送；第 5 步由 app.relaunch 完成。 */
  onMigrationProgress: (cb: (step: number) => void): (() => void) => {
    const listener = (_event: Electron.IpcRendererEvent, step: number): void => cb(step);
    ipcRenderer.on("desktop:migration-progress", listener);
    return () => ipcRenderer.removeListener("desktop:migration-progress", listener);
  },
  /** #220 系统通知：标题/正文/会话 id/是否仅后台，主进程按前台状态决定是否弹 OS 通知。 */
  notify: (payload: { title: string; body: string; sessionId: string; onlyWhenBackground: boolean }): void =>
    ipcRenderer.send("desktop:notify", payload),
  /** #220 点击 OS 通知 → 主进程回传会话 id，前端导航到对应会话。 */
  onNavigateSession: (cb: (sessionId: string) => void): void => {
    ipcRenderer.on("desktop:navigate-session", (_e, sessionId: string) => cb(sessionId));
  },
  /** 应用版本号。 */
  getAppVersion: (): Promise<string> => ipcRenderer.invoke("desktop:get-app-version"),
  /** #283 关窗行为：读取/设置「点 × 缩托盘」（默认 true）；false = 真正退出。 */
  getCloseBehavior: (): Promise<{ closeToTray: boolean }> => ipcRenderer.invoke("desktop:get-close-behavior"),
  setCloseBehavior: (closeToTray: boolean): Promise<{ closeToTray: boolean }> =>
    ipcRenderer.invoke("desktop:set-close-behavior", { closeToTray }),
  /** 三态主题：main 统一控制 nativeTheme，并回传当前生效的 dark/light。 */
  getThemeState: (): Promise<{ source: "dark" | "light" | "system"; effective: "dark" | "light" }> =>
    ipcRenderer.invoke("desktop:theme-get-state"),
  setTheme: (source: "dark" | "light" | "system"): Promise<{ source: "dark" | "light" | "system"; effective: "dark" | "light" }> =>
    ipcRenderer.invoke("desktop:theme-set", source),
  onThemeChanged: (cb: (state: { source: "dark" | "light" | "system"; effective: "dark" | "light" }) => void): (() => void) => {
    const listener = (_event: Electron.IpcRendererEvent, state: { source: "dark" | "light" | "system"; effective: "dark" | "light" }) => cb(state);
    ipcRenderer.on("desktop:theme-changed", listener);
    return () => ipcRenderer.removeListener("desktop:theme-changed", listener);
  },

  /* ==================== 桌宠「墨滴仔」（设计文档 v0.4） ====================
   * 状态持久化在主进程（~/.moforge/pet.json），设置页只经此桥读写；
   * 两级关闭（enabled=false / visible=false）在主进程一律销毁窗口，无后台残留。 */

  /** 设置页：读取桌宠开关状态。 */
  petGetState: (): Promise<{ enabled: boolean; visible: boolean }> =>
    ipcRenderer.invoke("desktop:pet-get-state"),
  /** 设置页：总开关（开启按 visible 决定是否立即出现；关闭即销毁窗口）。 */
  petSetEnabled: (enabled: boolean): Promise<void> => ipcRenderer.invoke("desktop:pet-set-enabled", enabled),
  /** 设置页：显隐切换（隐身 = 告别动画后销毁窗口）。 */
  petSetVisible: (visible: boolean): Promise<void> => ipcRenderer.invoke("desktop:pet-set-visible", visible),
  /** 桌宠窗口：拖拽增量（渲染层算 delta，主进程 setPosition 并节流落盘）。 */
  petMoveBy: (dx: number, dy: number): void => {
    // #278 桥层闸门：渲染层异常事件可能送来 NaN，typeof NaN === "number" 骗过主进程守卫。
    if (!Number.isFinite(dx) || !Number.isFinite(dy)) return;
    ipcRenderer.send("desktop:pet-move-by", dx, dy);
  },
  /** 桌宠窗口：右键「隐身一会儿」。 */
  petRequestHide: (): void => ipcRenderer.send("desktop:pet-hide"),
  /** 桌宠窗口：空白区点击穿透开关（forward 模式，穿透中仍可随时解除）。 */
  petSetClickThrough: (clickThrough: boolean): void =>
    ipcRenderer.send("desktop:pet-click-through", clickThrough),
  /** 桌宠窗口：告别动画通知（主进程销毁前 300ms 推送）。 */
  onPetFarewell: (cb: () => void): void => {
    ipcRenderer.on("pet:farewell", () => cb());
  },
  /** 桌宠窗口：首次开启引导（只播一次，主进程用 greeted 标记去重）。 */
  onPetGreeting: (cb: () => void): void => {
    ipcRenderer.on("pet:greeting", () => cb());
  },
  /** 桌宠窗口：系统主题同步（true=暗色；sandbox 渲染层拿不到 nativeTheme）。 */
  onPetTheme: (cb: (dark: boolean) => void): void => {
    ipcRenderer.on("pet:theme", (_e, dark: boolean) => cb(dark));
  },
});