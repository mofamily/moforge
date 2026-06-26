/**
 * useConfig - 浏览器版配置管理
 *
 * 通过 HTTP API 与后端服务器交互，管理应用配置。
 */

import { ref } from "vue";
import { useSettingsStore, type AppSettings } from "../stores/settings";

export function useConfig() {
  const settingsStore = useSettingsStore();
  const isLoading = ref(false);
  const isLoaded = ref(false);

  async function loadConfig() {
    isLoading.value = true;
    try {
      const res = await fetch("/api/config");
      const data = await res.json();
      if (data.config) {
        const config = data.config as Partial<AppSettings>;
        settingsStore.updateSettings(config);
      }
      isLoaded.value = true;
    } catch {
      // Use defaults if server is not available
      isLoaded.value = true;
    } finally {
      isLoading.value = false;
    }
  }

  async function saveConfig() {
    try {
      await fetch("/api/config", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(settingsStore.settings),
      });
    } catch {
      // Silently fail - config is in localStorage as backup
    }
  }

  function exportConfig(): string {
    return JSON.stringify(settingsStore.settings, null, 2);
  }

  function importConfig(json: string): boolean {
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
    isLoading,
    isLoaded,
    loadConfig,
    saveConfig,
    exportConfig,
    importConfig,
  };
}
