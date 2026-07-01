import { defineStore } from "pinia";
import { ref } from "vue";
import { sessionApi, type SessionInfo } from "../api/session";

export const useSessionStore = defineStore("session", () => {
  const sessions = ref<SessionInfo[]>([]);
  const activeSessionId = ref<string | null>(null);
  const loading = ref(false);

  async function loadSessions() {
    loading.value = true;
    try {
      sessions.value = await sessionApi.list();
    } catch {
      // ignore
    } finally {
      loading.value = false;
    }
  }

  async function createSession(name: string, projectPath?: string, model?: string) {
    const session = await sessionApi.create({ name, projectPath, model });
    sessions.value.unshift(session);
    activeSessionId.value = session.id;
    return session;
  }

  async function switchSession(id: string) {
    activeSessionId.value = id;
    try {
      const { useChatStore } = await import("../stores/chat");
      useChatStore().loadMessages(id);
      const { useProjectStore } = await import("../stores/project");
      const projectStore = useProjectStore();
      projectStore.setSessionId(id);
      // 先获取 session meta（触发后端 workspaceMap 注册）
      const sessionMeta = await sessionApi.get(id);
      // 如果 session 有 projectPath，自动初始化 workspace
      if (sessionMeta.projectPath && !projectStore.rootPath) {
        try {
          const initRes = await fetch("/api/project/init", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ path: sessionMeta.projectPath, workspaceId: id }),
          });
          if (initRes.ok) {
            const data = await initRes.json();
            projectStore.setProject(data.rootPath, data.name, data.type);
            projectStore.setFiles(data.files || []);
            return;
          }
        } catch { /* fall through to loadProjectInfo */ }
      }
      await projectStore.loadProjectInfo(id);
      if (projectStore.rootPath) {
        await projectStore.loadFileTree();
      }
    } catch {
      // ignore
    }
  }

  async function deleteSession(id: string) {
    await sessionApi.delete(id);
    sessions.value = sessions.value.filter((s) => s.id !== id);
    if (activeSessionId.value === id) {
      activeSessionId.value = sessions.value[0]?.id ?? null;
      if (activeSessionId.value) {
        try {
          const { useChatStore } = await import("../stores/chat");
          useChatStore().loadMessages(activeSessionId.value);
        } catch {
          // ignore
        }
      }
    }
  }

  async function updateSessionName(id: string, name: string) {
    const updated = await sessionApi.update(id, { name });
    const idx = sessions.value.findIndex((s) => s.id === id);
    if (idx !== -1) sessions.value[idx] = updated;
  }

  function incrementMessageCount(id: string) {
    const session = sessions.value.find((s) => s.id === id);
    if (session) session.messageCount++;
  }

  return {
    sessions,
    activeSessionId,
    loading,
    loadSessions,
    createSession,
    switchSession,
    deleteSession,
    updateSessionName,
    incrementMessageCount,
  };
});
