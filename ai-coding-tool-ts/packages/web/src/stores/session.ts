import { defineStore } from "pinia";
import { ref } from "vue";
import { sessionApi, type SessionInfo } from "../api/session";
import { useTimelineStore } from "./timeline";

export const useSessionStore = defineStore("session", () => {
  const sessions = ref<SessionInfo[]>([]);
  const activeSessionId = ref<string | null>(null);
  const loading = ref(false);
  const switchError = ref<string | null>(null);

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
    const previousSessionId = activeSessionId.value;
    switchError.value = null;
    try {
      const { useAgent } = await import("../composables/useAgent");
      const agent = useAgent();
      if (previousSessionId && previousSessionId !== id) {
        await agent.cancelSession(previousSessionId);
      } else {
        agent.cleanupWS();
      }

      activeSessionId.value = id;
      const { useChatStore } = await import("../stores/chat");
      const chatStore = useChatStore();
      const timelineStore = useTimelineStore();
      await chatStore.loadMessages(id);

      const { useTaskStore } = await import("../stores/task");
      const { chatApi } = await import("../api/chat");
      const taskStore = useTaskStore();
      try {
        const snapshot = await chatApi.getTaskState(id);
        if (snapshot.plan) {
          taskStore.hydratePlan(
            { planId: snapshot.plan.id, status: snapshot.plan.status },
            snapshot.steps.map((s) => ({
              id: s.id,
              title: s.title,
              description: s.description || "",
              status: s.status,
              safety: s.safety,
              complexity: s.complexity,
              dependencies: s.dependencies_json ? JSON.parse(s.dependencies_json) : [],
              detail: s.result_summary || undefined,
              result: s.result_summary || undefined,
            }))
          );
        } else {
          taskStore.clear();
        }
        timelineStore.hydrateFromHistory(id, chatStore.messages, snapshot);
      } catch {
        taskStore.clear();
        timelineStore.hydrateFromHistory(id, chatStore.messages, { plan: null, steps: [], toolCalls: [] });
      }

      const { useProjectStore } = await import("../stores/project");
      const projectStore = useProjectStore();
      projectStore.setSessionId(id);

      const sessionMeta = await sessionApi.get(id);

      if (sessionMeta.projectPath && projectStore.rootPath !== sessionMeta.projectPath) {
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
        } catch (e) { switchError.value = "init failed: " + e; }
      }

      await projectStore.loadProjectInfo(id);
      if (projectStore.rootPath) {
        await projectStore.loadFileTree();
      }
    } catch (e) {
      switchError.value = "switch failed: " + (e instanceof Error ? e.message : String(e));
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
    switchError,
    loadSessions,
    createSession,
    switchSession,
    deleteSession,
    updateSessionName,
    incrementMessageCount,
  };
});
