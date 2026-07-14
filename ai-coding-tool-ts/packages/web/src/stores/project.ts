import { defineStore } from "pinia";
import { ref, computed } from "vue";
import { sessionApi } from "../api/session";

/**
 * 文件树节点：既可能是文件也可能是目录，目录通过 `children` 嵌套子节点。
 */
export interface ProjectFile {
  /** 完整路径（用于读取内容与定位） */
  path: string;
  /** 展示名（文件名/目录名） */
  name: string;
  /** 节点类型 */
  type: "file" | "directory";
  /** 子节点（仅目录有），用于前端懒加载/展开 */
  children?: ProjectFile[];
  /** 目录当前是否已展开 */
  expanded?: boolean;
}

/**
 * 项目（工作区）Store — 负责当前会话绑定项目的元信息、文件树、文件内容与增删改。
 *
 * 所有接口请求都会带上当前会话 id（workspaceId），因此切换会话后需先调用
 * `setSessionId` 再加载对应项目数据。
 */
export const useProjectStore = defineStore("project", () => {
  const rootPath = ref("");
  const projectName = ref("");
  const projectType = ref<string>("unknown");
  const files = ref<ProjectFile[]>([]);
  const selectedFile = ref<string | null>(null);
  const fileContent = ref<Record<string, string>>({});

  const fileTree = computed(() => files.value);
  const currentWorkspace = computed(() => rootPath.value || projectName.value || "未设置");

  let currentSessionId: string | null = null;

  function setSessionId(id: string | null) {
    currentSessionId = id;
  }

  function _query() {
    return currentSessionId ? `workspaceId=${encodeURIComponent(currentSessionId)}` : "";
  }

  async function loadProjectInfo(sessionId?: string) {
    try {
      if (sessionId) currentSessionId = sessionId;
      const q = _query();
      const res = await fetch(`/api/project/info${q ? "?" + q : ""}`);
      if (res.ok) {
        const data = await res.json();
        rootPath.value = data.rootPath;
        projectName.value = data.name;
        projectType.value = data.type;
      }
    } catch {
      // ignore
    }
  }

  async function loadFileTree() {
    try {
      const q = _query();
      const res = await fetch(`/api/project/files${q ? "?" + q : ""}`);
      if (res.ok) {
        files.value = await res.json();
      }
    } catch {
      // ignore
    }
  }

  async function loadFileContent(path: string) {
    try {
      const q = _query();
      const res = await fetch(`/api/project/file?path=${encodeURIComponent(path)}${q ? "&" + q : ""}`);
      if (res.ok) {
        const data = await res.json();
        fileContent.value[path] = data.content;
        selectedFile.value = path;
      }
    } catch {
      // ignore
    }
  }

  function setProject(path: string, name: string, type: string) {
    rootPath.value = path;
    projectName.value = name;
    projectType.value = type;
  }

  function setFiles(newFiles: ProjectFile[]) {
    files.value = newFiles;
  }

  function toggleExpand(filePath: string) {
    const toggle = (items: ProjectFile[]): boolean => {
      for (const item of items) {
        if (item.path === filePath) {
          item.expanded = !item.expanded;
          return true;
        }
        if (item.children && toggle(item.children)) return true;
      }
      return false;
    };
    toggle(files.value);
  }

  function selectFile(path: string) {
    selectedFile.value = path;
    if (!fileContent.value[path]) {
      loadFileContent(path);
    }
  }

  function setFileContent(path: string, content: string) {
    fileContent.value[path] = content;
  }

  async function saveFileContent(path: string, content: string) {
    const q = currentSessionId ? `workspaceId=${encodeURIComponent(currentSessionId)}` : "";
    const res = await fetch(`/api/project/file${q ? "?" + q : ""}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ path, content, workspaceId: currentSessionId }),
    });
    if (res.ok) {
      setFileContent(path, content);
      return true;
    }
    return false;
  }

  /**
   * 选择/切换工作区目录（per_workspace 语义）。
   *
   * 关键修复：不再"改写当前会话的 project_path"（那会导致选 A 却显示 B 的历史数据），
   * 而是按目录**切/建会话**：
   * - 该目录已有会话 → 复用并 switchSession（自动加载其消息/任务/文件树）；
   * - 否则新建一个绑定该目录的会话再切换。
   * 由 switchSession 统一联动各 store，避免"假切换"。
   *
   * @param path 目标工作区目录
   */
  async function setWorkspace(path: string): Promise<void> {
    try {
      const ws = await sessionApi.open({ path });
      const { useSessionStore } = await import("./session");
      const sessionStore = useSessionStore();
      // 新建的会话需要出现在侧边栏，先刷新列表再切换
      await sessionStore.loadSessions();
      await sessionStore.switchSession(ws.id);
      // 兜底同步展示字段（switchSession 正常已设置，这里防御空值）
      if (!rootPath.value) {
        rootPath.value = ws.projectPath || path;
        projectName.value = ws.name || path;
      }
    } catch {
      // 网络/后端异常兜底：至少更新展示，不阻断输入
      rootPath.value = path;
      projectName.value = path;
    }
  }

  return {
    rootPath,
    projectName,
    projectType,
    files,
    selectedFile,
    fileContent,
    fileTree,
    currentWorkspace,
    setSessionId,
    loadProjectInfo,
    loadFileTree,
    loadFileContent,
    setProject,
    setFiles,
    setWorkspace,
    toggleExpand,
    selectFile,
    setFileContent,
    saveFileContent,
  };
});
