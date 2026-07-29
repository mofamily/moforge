import { ref, onMounted } from "vue";
import { useSessionStore } from "../stores/session";
import { useChatStore } from "../stores/chat";
import { useSettingsStore } from "../stores/settings";
import { useProjectStore } from "../stores/project";

/**
 * 会话 Composable — 串联会话 Store，处理应用启动时的初始化与
 * 新建/切换/删除会话等 UI 交互。挂载时自动 `initialize`。
 *
 * @returns 会话列表、当前激活 id、加载态及会话操作方法的集合
 */
export function useSession() {
  const sessionStore = useSessionStore();
  const chatStore = useChatStore();
  const settingsStore = useSettingsStore();
  const projectStore = useProjectStore();
  const initialized = ref(false);

  /** 首次进入时加载会话列表；无激活会话则创建默认会话，否则载入历史消息 */
  async function initialize() {
    if (initialized.value) return;
    await sessionStore.loadSessions();
    if (!sessionStore.activeSessionId) {
      await sessionStore.createSession("默认会话", "/workspace");
    } else {
      await chatStore.loadMessages(sessionStore.activeSessionId);
    }
    initialized.value = true;
  }

  /** 以当前激活提供商的模型新建一个会话 */
  function newSession() {
    const provider = settingsStore.activeProvider;
    // 不再用 "/workspace" 作为兜底（那是后端容器路径，本机不存在）：
    // 如果用户还没选过工作目录，rootPath 为空，让上层在 picker 弹完后再触发新建。
    sessionStore.createSession(
      `会话 ${(sessionStore.sessions.length || 0) + 1}`,
      projectStore.rootPath || undefined,
      provider?.model
    );
  }

  /** 切换到指定会话并加载其全部关联数据 */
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
