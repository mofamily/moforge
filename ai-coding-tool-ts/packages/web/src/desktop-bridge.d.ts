// 创建时间：2026-11-10 01:41:03 · #216 桌面原生桥全局类型（preload contextBridge 暴露；web 独立运行时为 undefined）
export {};

declare global {
  interface Window {
    mofangDesktop?: {
      isDesktop: boolean;
      /** 原生目录选择对话框，取消返回 null。 */
      pickDirectory(): Promise<string | null>;
      /** 本轮完成通知（主进程判断窗口不在前台才弹）。 */
      notifyRunDone(): void;
      /** 应用版本号。 */
      getAppVersion(): Promise<string>;
    };
  }
}