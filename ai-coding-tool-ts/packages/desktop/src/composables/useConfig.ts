/**
 * UseConfig。
 *
 * 导出符号：useConfig。
 */
import { ref } from "vue";
import { useSettingsStore, type AppSettings } from "../stores/settings";

/**
 * useConfig — 配置持久化组合式函数（localStorage 桥接）。
 *
 * 职责：把设置（AppSettings）在 localStorage 键 "mofang-config" 上做读写，
 * 并提供 JSON 导入 / 导出能力，供设置面板或配置迁移场景复用。
 * 调用时会立即尝试从 localStorage 恢复配置（loadConfig）。
 */
export function useConfig() {
  const settingsStore = useSettingsStore();
  const isLoaded = ref(false);

  /** 从 localStorage 恢复配置；解析失败则忽略，沿用默认值。 */
  function loadConfig() {
    const stored = localStorage.getItem("mofang-config");
    if (stored) {
      try {
        const config = JSON.parse(stored) as Partial<AppSettings>;
        settingsStore.updateSettings(config);
      } catch {
        // ignore parse errors, use defaults
      }
    }
    isLoaded.value = true;
  }

  /** 将当前设置写入 localStorage（键 "mofang-config"）。 */
  function saveConfig() {
    localStorage.setItem("mofang-config", JSON.stringify(settingsStore.settings));
  }

  /** 导出当前设置为格式化的 JSON 字符串。 */
  function exportConfig(): string {
    return JSON.stringify(settingsStore.settings, null, 2);
  }

  /** 从 JSON 字符串导入配置并持久化；解析失败返回 false。 */
  function importConfig(json: string) {
    try {
      const config = JSON.parse(json) as Partial<AppSettings>;
      settingsStore.updateSettings(config);
      saveConfig();
      return true;
    } catch {
      return false;
    }
  }

  loadConfig();

  return {
    isLoaded,
    loadConfig,
    saveConfig,
    exportConfig,
    importConfig,
  };
}
