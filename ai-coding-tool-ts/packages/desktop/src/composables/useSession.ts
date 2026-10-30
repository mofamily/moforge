/**
 * UseSession。
 *
 * 导出符号：SessionMeta, useSession。
 */
import { ref, watch } from "vue";



/**

 * SessionMeta — 本地会话的元数据快照。

 *

 * 描述一次对话会话的标识、归属项目、所用模型与统计信息，

 * 持久化于 localStorage（键 "mofang-sessions"）。

 */

export interface SessionMeta {

  id: string;

  name: string;

  projectPath: string;

  model: string;

  createdAt: string;

  updatedAt: string;

  messageCount: number;

}



/**

 * useSession — 会话管理组合式函数（localStorage 持久化）。

 *

 * 职责：维护会话列表与当前激活会话，提供新建 / 切换 / 删除 / 重命名 / 计数自增，

 * 并在每次变更后写回 localStorage。调用时立即从 localStorage 恢复会话。

 */

export function useSession() {

  const sessions = ref<SessionMeta[]>([]);

  const activeSessionId = ref<string | null>(null);



/**
 * 从本地存储加载会话列表。
 */
  function loadSessions() {

    // 品牌改名：旧键 aitool-sessions → mofang-sessions，一次性迁移
  const legacy = localStorage.getItem("aitool-sessions");
  if (legacy && !localStorage.getItem("mofang-sessions")) {
    localStorage.setItem("mofang-sessions", legacy);
    localStorage.removeItem("aitool-sessions");
  }
  const stored = localStorage.getItem("mofang-sessions");

    if (stored) {

      try {

        sessions.value = JSON.parse(stored);

      } catch {

        sessions.value = [];

      }

    }

  }



/**
 * 把当前会话列表持久化到本地存储。
 */
  function saveSessions() {

    localStorage.setItem("mofang-sessions", JSON.stringify(sessions.value));

  }



/**
 * 创建新会话（写入存储并返回元数据）。
 * @param name 会话名
 * @param projectPath 项目路径
 * @param model 模型
 * @returns 新会话元数据
 */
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



/**
 * 切换到指定会话并加载其状态。
 * @param id 会话 ID
 */
  function switchSession(id: string) {

    const session = sessions.value.find((s) => s.id === id);

    if (session) {

      activeSessionId.value = id;

      session.updatedAt = new Date().toISOString();

      saveSessions();

    }

  }



/**
 * 删除指定会话（从存储移除）。
 * @param id 会话 ID
 */
  function deleteSession(id: string) {

    sessions.value = sessions.value.filter((s) => s.id !== id);

    if (activeSessionId.value === id) {

      activeSessionId.value = sessions.value[0]?.id ?? null;

    }

    saveSessions();

  }



/**
 * 重命名会话。
 * @param id 会话 ID
 * @param name 新名称
 */
  function updateSessionName(id: string, name: string) {

    const session = sessions.value.find((s) => s.id === id);

    if (session) {

      session.name = name;

      session.updatedAt = new Date().toISOString();

      saveSessions();

    }

  }



/**
 * 递增某会话的消息计数（用于列表展示未读/活跃度）。
 * @param id 会话 ID
 */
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

