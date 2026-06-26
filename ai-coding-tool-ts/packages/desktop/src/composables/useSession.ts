import { ref, watch } from "vue";

export interface SessionMeta {
  id: string;
  name: string;
  projectPath: string;
  model: string;
  createdAt: string;
  updatedAt: string;
  messageCount: number;
}

export function useSession() {
  const sessions = ref<SessionMeta[]>([]);
  const activeSessionId = ref<string | null>(null);

  function loadSessions() {
    const stored = localStorage.getItem("aitool-sessions");
    if (stored) {
      try {
        sessions.value = JSON.parse(stored);
      } catch {
        sessions.value = [];
      }
    }
  }

  function saveSessions() {
    localStorage.setItem("aitool-sessions", JSON.stringify(sessions.value));
  }

  function createSession(name: string, projectPath: string, model: string): SessionMeta {
    const session: SessionMeta = {
      id: crypto.randomUUID(),
      name,
      projectPath,
      model,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      messageCount: 0,
    };
    sessions.value.unshift(session);
    activeSessionId.value = session.id;
    saveSessions();
    return session;
  }

  function switchSession(id: string) {
    const session = sessions.value.find((s) => s.id === id);
    if (session) {
      activeSessionId.value = id;
      session.updatedAt = new Date().toISOString();
      saveSessions();
    }
  }

  function deleteSession(id: string) {
    sessions.value = sessions.value.filter((s) => s.id !== id);
    if (activeSessionId.value === id) {
      activeSessionId.value = sessions.value[0]?.id ?? null;
    }
    saveSessions();
  }

  function updateSessionName(id: string, name: string) {
    const session = sessions.value.find((s) => s.id === id);
    if (session) {
      session.name = name;
      session.updatedAt = new Date().toISOString();
      saveSessions();
    }
  }

  function incrementMessageCount(id: string) {
    const session = sessions.value.find((s) => s.id === id);
    if (session) {
      session.messageCount++;
      session.updatedAt = new Date().toISOString();
      saveSessions();
    }
  }

  loadSessions();

  return {
    sessions,
    activeSessionId,
    createSession,
    switchSession,
    deleteSession,
    updateSessionName,
    incrementMessageCount,
  };
}
