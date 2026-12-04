// 创建时间：2026-11-13 19:41:46 · 桌宠「墨滴仔」窗口生命周期（设计文档 v0.4 §5/§6）
// 两级关闭（enabled=false / visible=false）一律销毁窗口：hide 只是不可见，BrowserWindow 与
// 渲染进程仍驻留、呼吸/眨眼定时器仍在跑；页面极轻（单 SVG 零依赖）重建几百 ms 无感，
// 动画全循环无中间状态可留 —— 关了就是真关了，与用户对「关闭」的直觉一致。
import { app, BrowserWindow, nativeTheme, screen } from "electron";
import path from "node:path";
import { loadPetState, savePetState, type PetPosition, type PetState } from "./pet-state";

/** 窗口尺寸：大于角色 viewBox（200x210）——底部锚定角色，顶部留白给气泡对话，四周留白给右键菜单；
 *  空白区经 setIgnoreMouseEvents 点击穿透，不挡桌面（见 setPetClickThrough）。 */
export const PET_WINDOW_WIDTH = 320;
export const PET_WINDOW_HEIGHT = 330;
const PET_SVG_WIDTH = 200;
const PET_SVG_HEIGHT = 210;
/** 告别动画时长：销毁前给渲染层播一段短动画再 destroy。 */
const FAREWELL_MS = 300;
/** 记忆位置是否仍可见的判定边距（px）：窗口主体留在屏幕内才算有效记忆。 */
const POS_MARGIN = 40;

let petWin: BrowserWindow | null = null;
let petState: PetState = loadPetState();
let positionSaveTimer: NodeJS.Timeout | null = null;
let onStateChangeListener: (() => void) | null = null;
let themeListenerBound = false;

export function getPetState(): PetState {
  return petState;
}

/** 状态变化回调：main.ts 用来重建托盘菜单（enabled=false 时菜单里不出现桌宠项）。 */
export function setPetStateChangeListener(cb: (() => void) | null): void {
  onStateChangeListener = cb;
}

function persist(): void {
  savePetState(petState);
  onStateChangeListener?.();
}

function assetRoot(): string {
  return app.isPackaged ? path.join(process.resourcesPath, "app") : path.resolve(__dirname, "..");
}

/** 默认落位：主屏工作区右下角，留 24px 边距不压任务栏。 */
function defaultPosition(): PetPosition {
  const workArea = screen.getPrimaryDisplay().workArea;
  return {
    x: workArea.x + workArea.width - PET_WINDOW_WIDTH - 24,
    y: workArea.y + workArea.height - PET_WINDOW_HEIGHT - 24,
  };
}

/** 记忆位置仍在某块可见屏幕内才复用，否则回落默认位置（拔显示器/改分辨率场景）。 */
function clampPosition(pos: PetPosition | null): PetPosition {
  if (!pos) return defaultPosition();
  const visible = screen.getAllDisplays().some((d) => {
    const a = d.workArea;
    return (
      pos.x + PET_WINDOW_WIDTH > a.x + POS_MARGIN &&
      pos.x < a.x + a.width - POS_MARGIN &&
      pos.y + PET_WINDOW_HEIGHT > a.y + POS_MARGIN &&
      pos.y < a.y + a.height - POS_MARGIN
    );
  });
  return visible ? pos : defaultPosition();
}

function createPetWindow(): void {
  if (petWin) return;
  const pos = clampPosition(petState.position);
  petWin = new BrowserWindow({
    width: PET_WINDOW_WIDTH,
    height: PET_WINDOW_HEIGHT,
    x: pos.x,
    y: pos.y,
    show: false,
    frame: false,
    transparent: true,
    alwaysOnTop: true,
    skipTaskbar: true,
    hasShadow: false,
    resizable: false,
    maximizable: false,
    fullscreenable: false,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  // 桌面层之上（screen-saver 层级），确保不被普通置顶窗口挡住
  petWin.setAlwaysOnTop(true, "screen-saver");
  // Alt+F4 等系统关闭路径：按「隐身」语义处理（销毁 + visible=false 落盘），状态永不悬空。
  // destroy() 不触发 close 事件，因此这里的 preventDefault 不会和自己打架。
  petWin.on("close", (e) => {
    e.preventDefault();
    void hidePet();
  });
  petWin.once("ready-to-show", () => {
    if (!petWin) return;
    petWin.show();
    // 首次开启引导只播一次：打招呼 + 提示拖拽/右键（设计文档 §6 默认值说明）
    if (!petState.greeted) {
      petWin.webContents.send("pet:greeting");
      petState.greeted = true;
      persist();
    }
  });
  // #237 修正：主题 IPC 必须在页面 loadFile 完成、渲染层注册监听之后再发。
  // 旧实现在 loadFile 前 send，渲染层尚未注册 "pet:theme" 监听器 → 消息丢失，
  // 系统暗色主题下桌宠首启仍显示浅色。改到 did-finish-load 后发送。
  void petWin.loadFile(path.join(assetRoot(), "pet", "index.html")).then(() => {
    if (!petWin) return;
    petWin.webContents.send("pet:theme", nativeTheme.shouldUseDarkColors);
  });
}

function destroyPetWindow(farewell: boolean): void {
  const win = petWin;
  if (!win) return;
  petWin = null;
  if (farewell) {
    try {
      win.webContents.send("pet:farewell");
    } catch {
      // 窗口已异常则跳过动画，直接销毁
    }
    setTimeout(() => {
      if (!win.isDestroyed()) win.destroy();
    }, FAREWELL_MS);
  } else {
    if (!win.isDestroyed()) win.destroy();
  }
}

function bindThemeListener(): void {
  if (themeListenerBound) return;
  themeListenerBound = true;
  nativeTheme.on("updated", () => {
    petWin?.webContents.send("pet:theme", nativeTheme.shouldUseDarkColors);
  });
}

/** 显示墨滴仔（设置页「显示」/托盘「显示墨滴仔」）：置 visible 并按需创建窗口。 */
export function showPet(): void {
  bindThemeListener();
  petState.visible = true;
  persist();
  createPetWindow();
}

/** 隐身（托盘/桌宠右键/设置页）：告别动画后销毁窗口，真零后台。 */
export function hidePet(): void {
  petState.visible = false;
  persist();
  destroyPetWindow(true);
}

/** 总开关（设置页）：开启按 visible 决定是否立即出现；关闭即销毁。 */
export function setPetEnabled(enabled: boolean): void {
  bindThemeListener();
  petState.enabled = enabled;
  persist();
  if (enabled) {
    if (petState.visible) createPetWindow();
  } else {
    destroyPetWindow(true);
  }
}

/** 启动恢复：仅 enabled && visible 才创建窗口（默认关闭 → 装完桌面干净）。 */
export function restorePetOnBoot(): void {
  if (petState.enabled && petState.visible) {
    bindThemeListener();
    createPetWindow();
  }
}

/** 退出清理：不播告别动画，直接销毁，别拖住退出看门狗。 */
export function destroyPetOnQuit(): void {
  destroyPetWindow(false);
}

/** 渲染层拖拽：按增量移动窗口。拖拽期间高频调用，落盘节流 500ms。 */
export function movePetBy(dx: number, dy: number): void {
  if (!petWin || petWin.isDestroyed()) return;
  if (!Number.isFinite(dx) || !Number.isFinite(dy)) return;
  const bounds = petWin.getBounds();
  // #278：校验「相加结果」而非仅增量——bounds 异常或浮点溢出同样会传给 native 抛错。
  const nx = bounds.x + dx;
  const ny = bounds.y + dy;
  if (!Number.isFinite(nx) || !Number.isFinite(ny)) return;
  try {
    petWin.setPosition(nx, ny);
  } catch {
    // 拖拽瞬间窗口被销毁等竞态下 setPosition 会抛；装饰性功能不该弹主进程错误框。
    return;
  }
  petState.position = { x: nx, y: ny };
  if (positionSaveTimer) return;
  positionSaveTimer = setTimeout(() => {
    positionSaveTimer = null;
    savePetState(petState);
  }, 500);
}

/** 点击穿透：光标在角色/菜单之外时空白区放行桌面点击；forward:true 保证
 *  穿透期间渲染层仍收得到 mousemove，可以随时反向解除。 */
export function setPetClickThrough(clickThrough: boolean): void {
  if (!petWin || petWin.isDestroyed()) return;
  petWin.setIgnoreMouseEvents(clickThrough === true, { forward: true });
}
