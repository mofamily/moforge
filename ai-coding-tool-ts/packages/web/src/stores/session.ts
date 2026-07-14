import { defineStore } from "pinia";
import { ref } from "vue";
import { sessionApi, type SessionInfo } from "../api/session";
import { useTimelineStore } from "./timeline";

/**
 * 会话（工作区）Store — 维护会话列表与当前激活会话，并负责会话切换时的
 * 跨 store 联动（取消旧会话 WS、加载消息/任务/时间线/项目）。
 */
export const useSessionStore = defineStore("session", () => {
  const sessions = ref<SessionInfo[]>([]);
  const activeSessionId = ref<string | null>(null);
  const loading = ref(false);
  const switchError = ref<string | null>(null);

  /** 从后端拉取全部会话列表 */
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

  /** 创建新会话并立即切换为当前激活会话 */
  async function createSession(name: string, projectPath?: string, model?: string) {
    const session = await sessionApi.create({ name, projectPath, model });
    sessions.value.unshift(session);
    activeSessionId.value = session.id;
    return session;
  }

  /**
   * 切换到指定会话：先取消/清理旧会话的 WebSocket，再依次加载
   * 消息、任务计划、时间线、项目信息与文件树，最后按需初始化项目。
   */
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
              parentStepId: s.parent_step_id ?? null,
              depth: s.depth ?? 0,
              path: s.path ?? "",
            })),
            snapshot.simpleTaskDone ?? false
          );
        } else {
          taskStore.clear();
          if (snapshot.simpleTaskDone) taskStore.setSimpleTaskDone(true);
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

  /** 删除会话，若删除的是当前激活会话则回退到列表首项 */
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

  /** 按 id 重命名会话并同步更新本地列表 */
  async function updateSessionName(id: string, name: string) {
    const updated = await sessionApi.update(id, { name });
    const idx = sessions.value.findIndex((s) => s.id === id);
    if (idx !== -1) sessions.value[idx] = updated;
  }

  /** 让指定会话的消息计数 +1（发送/接收消息后调用，用于侧边栏展示） */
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
