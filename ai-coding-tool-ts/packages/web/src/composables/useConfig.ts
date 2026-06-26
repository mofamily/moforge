import { watch } from "vue";
import { useSettingsStore } from "../stores/settings";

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
