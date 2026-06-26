/**
 * useSession - 浏览器版会话管理
 *
 * 通过 HTTP API 与后端服务器交互，管理会话的创建、切换和删除。
 */

import { ref } from "vue";

export interface SessionMeta {
  id: string;
  title: string;
  projectPath: string;
  model: string;
  createdAt: string;
  updatedAt: string;
  messages?: unknown[];
}

export function useSession() {
  const sessions = ref<SessionMeta[]>([]);
  const activeSessionId = ref<string | null>(null);
  const isLoading = ref(false);

  async function fetchSessions() {
    isLoading.value = true;
    try {
      const res = await fetch("/api/sessions");
      const data = await res.json();
      sessions.value = data.sessions || [];
    } catch {
      sessions.value = [];
    } finally {
      isLoading.value = false;
    }
  }

  async function createSession(
    name: string,
    projectPath: string,
    model: string
  ): Promise<SessionMeta | null> {
    try {
      const res = await fetch("/api/sessions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectPath, model }),
      });
      const data = await res.json();
      if (data.session) {
        data.session.title = name;
        sessions.value.unshift(data.session);
        activeSessionId.value = data.session.id;
        return data.session;
      }
    } catch {}
    return null;
  }

  async function switchSession(id: string) {
    try {
      const res = await fetch(`/api/sessions/${id}`);
      const data = await res.json();
      if (data.session) {
        activeSessionId.value = id;
        const idx = sessions.value.findIndex((s) => s.id === id);
        if (idx !== -1) {
          sessions.value[idx] = { ...sessions.value[idx], ...data.session };
        }
      }
    } catch {}
  }

  async function deleteSession(id: string) {
    try {
      await fetch(`/api/sessions/${id}`, { method: "DELETE" });
      sessions.value = sessions.value.filter((s) => s.id !== id);
      if (activeSessionId.value === id) {
        activeSessionId.value = sessions.value[0]?.id ?? null;
      }
    } catch {}
  }

  async function updateSessionName(id: string, name: string) {
    const idx = sessions.value.findIndex((s) => s.id === id);
    if (idx !== -1) {
      sessions.value[idx] = { ...sessions.value[idx], title: name };
    }
  }

  fetchSessions();

  return {
    sessions,
    activeSessionId,
    isLoading,
    fetchSessions,
    createSession,
    switchSession,
    deleteSession,
    updateSessionName,
  };
}
