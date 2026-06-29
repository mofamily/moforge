import { ref, onMounted } from "vue";
import { useSessionStore } from "../stores/session";
import { useSettingsStore } from "../stores/settings";

export function useSession() {
  const sessionStore = useSessionStore();
  const settingsStore = useSettingsStore();
  const initialized = ref(false);

  async function initialize() {
    if (initialized.value) return;
    await sessionStore.loadSessions();
    if (!sessionStore.activeSessionId) {
      await sessionStore.createSession("默认会话");
    }
    initialized.value = true;
  }

  function newSession() {
    const provider = settingsStore.activeProvider;
    sessionStore.createSession(
      `会话 ${(sessionStore.sessions.length || 0) + 1}`,
      undefined,
      provider?.model
    );
  }

  onMounted(() => {
    initialize();
  });

  return {
    sessions: sessionStore.sessions,
    activeSessionId: sessionStore.activeSessionId,
    loading: sessionStore.loading,
    newSession,
    createSession: newSession,
    switchSession: (id: string) => sessionStore.switchSession(id),
    deleteSession: (id: string) => sessionStore.deleteSession(id),
    updateSessionName: (id: string, name: string) => sessionStore.updateSessionName(id, name),
  };
}
