/**
 * UseSession。
 *
 * 导出符号：useSession。
 */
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
    if (sessionStore.sessions.length) {
      // 有历史会话：自动切换到最近一个（createdAt 降序）。
      // 其 projectPath 若有真实值则正常绑定；为空或为旧的 /workspace 占位则 rootPath 视为未就绪，
      // 交由首次发问时的 auto-workspace 自动建 dated 工作空间。
      const recent = [...sessionStore.sessions].sort(
        (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
      )[0];
      await sessionStore.switchSession(recent.id);
    } else {
      // 无会话：不再创建伪 /workspace 默认会话，留空等待用户显式选目录或首页直接发问（自动建工作空间）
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
