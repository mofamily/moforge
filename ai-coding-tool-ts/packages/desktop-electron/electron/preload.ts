// 创建时间：2026-11-10 01:41:03 · #216 安全桥：contextBridge 暴露最小原生能力（sandbox + contextIsolation）
import { contextBridge, ipcRenderer } from "electron";

contextBridge.exposeInMainWorld("mofangDesktop", {
  isDesktop: true,
  /** 原生目录选择对话框，取消返回 null。 */
  pickDirectory: (): Promise<string | null> => ipcRenderer.invoke("desktop:pick-directory"),
  /** 本轮任务完成通知（主进程判断窗口不在前台才弹）。 */
  notifyRunDone: (): void => ipcRenderer.send("desktop:notify-run-done"),
  /** 应用版本号。 */
  getAppVersion: (): Promise<string> => ipcRenderer.invoke("desktop:get-app-version"),
});