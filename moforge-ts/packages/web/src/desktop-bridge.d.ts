// 创建时间：2026-11-10 01:41:03 · #216 桌面原生桥全局类型（preload contextBridge 暴露；web 独立运行时为 undefined）
export {};

declare global {
  interface Window {
    moforgeDesktop?: {
      isDesktop: boolean;
      /** #242：首屏挂载完成，通知主进程显示窗口（消除冷启动空白窗）。 */
      appReady(): void;
      /** 原生目录选择对话框，取消返回 null。 */
      pickDirectory(): Promise<string | null>;
      /** #220：弹 OS 系统通知；onlyWhenBackground 的焦点判定在主进程，点击通知导航到 sessionId。 */
      notify(payload: { title: string; body: string; sessionId: string; onlyWhenBackground: boolean }): void;
      /** #220：注册「点击 OS 通知」回调（主进程经 IPC 通知前端导航到对应会话）。 */
      onNavigateSession(cb: (sessionId: string) => void): void;
      /** 应用版本号。 */
      getAppVersion(): Promise<string>;
      /** 桌面三态主题当前状态；effective 是系统/显式选择最终映射。 */
      getThemeState(): Promise<{ source: "dark" | "light" | "system"; effective: "dark" | "light" }>;
      /** 将 dark/light/system 选择同步到主进程 nativeTheme。 */
      setTheme(source: "dark" | "light" | "system"): Promise<{ source: "dark" | "light" | "system"; effective: "dark" | "light" }>;
      /** 主进程主题变化（含系统偏好变化）；返回取消订阅函数。 */
      onThemeChanged(cb: (state: { source: "dark" | "light" | "system"; effective: "dark" | "light" }) => void): () => void;
      /** 桌宠：读取开关状态（设置页）。 */
      petGetState(): Promise<{ enabled: boolean; visible: boolean }>;
      /** 桌宠：总开关（开启按 visible 决定是否立即出现；关闭即销毁窗口）。 */
      petSetEnabled(enabled: boolean): Promise<void>;
      /** 桌宠：显隐切换（隐身 = 告别动画后销毁窗口）。 */
      petSetVisible(visible: boolean): Promise<void>;
      /** 桌宠窗口：拖拽增量。 */
      petMoveBy(dx: number, dy: number): void;
      /** 桌宠窗口：右键「隐身一会儿」。 */
      petRequestHide(): void;
      /** 桌宠窗口：空白区点击穿透开关。 */
      petSetClickThrough(clickThrough: boolean): void;
      /** 桌宠窗口：告别动画通知。 */
      onPetFarewell(cb: () => void): void;
      /** 桌宠窗口：首次开启引导。 */
      onPetGreeting(cb: () => void): void;
      /** 桌宠窗口：系统主题同步（true=暗色）。 */
      onPetTheme(cb: (dark: boolean) => void): void;
    };
  }
}