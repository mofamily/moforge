/**
 * UseConfig。
 *
 * 导出符号：useConfig。
 */
import { watch } from "vue";
import { useSettingsStore } from "../stores/settings";

/**
 * 配置 Composable — 对设置 Store 的轻封装，并自动监听设置变化落盘。
 *
 * 通过 `watch(..., { deep: true })` 在任意设置字段变更后调用
 * `saveToServer`，免去组件手动保存。
 *
 * @returns 设置相关状态与操作方法的集合
 */
export function useConfig() {
  const store = useSettingsStore();

  watch(
    () => store.settings,
    () => {
      store.saveToServer();
    },
    { deep: true }
  );

  return {
    isOpen: store.isOpen,
    settings: store.settings,
    activeProvider: store.activeProvider,
    loadConfig: () => store.loadFromServer(),
    openSettings: () => store.openSettings(),
    closeSettings: () => store.closeSettings(),
    toggleSettings: () => store.toggleSettings(),
    updateSettings: (partial: Partial<typeof store.settings>) => store.updateSettings(partial),
    setActiveProvider: (id: string) => store.setActiveProvider(id),
    updateProvider: (id: string, partial: any) => store.updateProvider(id, partial),
  };
}
