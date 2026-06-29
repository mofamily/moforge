import { ref, onMounted } from "vue";
import { useSessionStore } from "../stores/session";
import { useChatStore } from "../stores/chat";
import { useSettingsStore } from "../stores/settings";

export function useSession() {
  const sessionStore = useSessionStore();
  const chatStore = useChatStore();
  const settingsStore = useSettingsStore();
  const initialized = ref(false);

  async function initialize() {
    if (initialized.value) return;
    await sessionStore.loadSessions();
    if (!sessionStore.activeSessionId) {
      await sessionStore.createSession("默认会话");
    } else {
      await chatStore.loadMessages(sessionStore.activeSessionId);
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

  async function switchAndLoad(id: string) {
    await sessionStore.switchSession(id);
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
    switchSession: switchAndLoad,
    deleteSession: (id: string) => sessionStore.deleteSession(id),
    updateSessionName: (id: string, name: string) => sessionStore.updateSessionName(id, name),
  };
}
