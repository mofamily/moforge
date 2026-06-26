import { ref } from "vue";
import { useSettingsStore, type AppSettings } from "../stores/settings";

export function useConfig() {
  const settingsStore = useSettingsStore();
  const isLoaded = ref(false);

  function loadConfig() {
    const stored = localStorage.getItem("aitool-config");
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

  function saveConfig() {
    localStorage.setItem("aitool-config", JSON.stringify(settingsStore.settings));
  }

  function exportConfig(): string {
    return JSON.stringify(settingsStore.settings, null, 2);
  }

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
