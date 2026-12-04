/**
 * Project。
 *
 * 导出符号：useProjectStore。
 */
import { defineStore } from "pinia";

import { ref, computed } from "vue";

import { sessionApi } from "../api/session";

import { getAuthHeaders } from "../api/auth";

import type { ProjectFile } from "../types/project";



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

  /** 本机真实默认工作目录（由后端 /default-workspace 提供，替代历史上不存在的 `/workspace` 占位）。

   *  首次访问时懒加载并缓存，供各处兜底使用，避免把无效路径绑定到会话导致文件读取全空。 */

  const defaultWorkspace = ref("");

  const files = ref<ProjectFile[]>([]);

  const selectedFile = ref<string | null>(null);

  const fileContent = ref<Record<string, string>>({});

  /** 变更版本号：Agent 写文件(file_changed)/任务结束时自增，驱动右侧「变更记录」面板实时刷新（§18.7 N2）。 */

  const changesVersion = ref(0);

  /** 最近打开的文件列表（问题5/§4.5.3：FilePreviewModal 顶部「最近打开」下拉数据源） */

  const recentFiles = ref<string[]>([]);



  const fileTree = computed(() => files.value);

  const currentWorkspace = computed(() => rootPath.value || projectName.value || "未设置");



  let currentSessionId: string | null = null;



/**
 * 设置当前会话 ID（关联项目上下文）。
 * @param id 会话 ID 或 null
 */
  function setSessionId(id: string | null) {

    currentSessionId = id;

  }



/**
 * 内部查询：向后端请求当前项目信息并写入 store（供 loadProjectInfo 等复用）。
 */
  function _query() {

    return currentSessionId ? `workspaceId=${encodeURIComponent(currentSessionId)}` : "";

  }



  /** 懒加载本机默认工作目录并缓存；失败时返回空串（调用方需自行决定是否弹选择器）。 */

  async function fetchDefaultWorkspace(): Promise<string> {

    if (defaultWorkspace.value) return defaultWorkspace.value;

    try {

      const res = await fetch("/api/project/default-workspace", { headers: { ...getAuthHeaders() } });

      if (res.ok) {

        const data = await res.json();

        defaultWorkspace.value = data.path || "";

      }

    } catch {

      // #253（扫描 P2）：保留上次数据但必须留可观测日志，避免把请求失败误读成「无文件/无变更」。
      console.warn("[project] 项目数据请求失败（保留上次数据）");

    }

    return defaultWorkspace.value;

  }



/**
 * 加载项目信息（名称/路径/模型），可选指定会话 ID。
 * @param sessionId 可选会话 ID
 */
  async function loadProjectInfo(sessionId?: string) {

    try {

      if (sessionId) currentSessionId = sessionId;

      const q = _query();

      const res = await fetch(`/api/project/info${q ? "?" + q : ""}`, { headers: { ...getAuthHeaders() } });

      if (res.ok) {

        const data = await res.json();

        // 后端 /api/project/info 返回 { project: { name, rootPath } }；兼容旧式扁平 { rootPath, name }

        const proj = data.project ?? data;

        rootPath.value = proj.rootPath ?? rootPath.value;

        projectName.value = proj.name ?? projectName.value;

        projectType.value = proj.type ?? projectType.value;

      }

    } catch {

      // #253（扫描 P2）：保留上次数据但必须留可观测日志，避免把请求失败误读成「无文件/无变更」。
      console.warn("[project] 项目数据请求失败（保留上次数据）");

    }

  }



/**
 * 从后端加载当前项目的文件树。
 */
  async function loadFileTree() {

    try {

      const q = _query();

      const res = await fetch(`/api/project/files${q ? "?" + q : ""}`, { headers: { ...getAuthHeaders() } });

      if (res.ok) {

        // 兼容两种返回：直接数组，或 { tree, root }（后端 project 路由实际返回前者包裹后者）。

        const data = await res.json();

        files.value = Array.isArray(data) ? data : (data?.tree ?? []);

      }

    } catch {

      // #253（扫描 P2）：保留上次数据但必须留可观测日志，避免把请求失败误读成「无文件/无变更」。
      console.warn("[project] 项目数据请求失败（保留上次数据）");

    }

  }



/**
 * 按路径从后端加载文件内容。
 * @param path 文件绝对路径
 */
  async function loadFileContent(path: string) {

    try {

      const q = _query();

      const res = await fetch(`/api/project/file?path=${encodeURIComponent(path)}${q ? "&" + q : ""}`, { headers: { ...getAuthHeaders() } });

      if (res.ok) {

        const data = await res.json();

        fileContent.value[path] = data.content;

        selectedFile.value = path;

      }

    } catch {

      // #253（扫描 P2）：保留上次数据但必须留可观测日志，避免把请求失败误读成「无文件/无变更」。
      console.warn("[project] 项目数据请求失败（保留上次数据）");

    }

  }



/**
 * 设置当前项目（路径/名称/类型）。
 * @param path 项目路径
 * @param name 项目名
 * @param type 项目类型
 */
  function setProject(path: string, name: string, type: string) {

    rootPath.value = path;

    projectName.value = name;

    projectType.value = type;

  }



/**
 * 替换当前文件树（响应式写入）。
 * @param newFiles 新文件树
 */
  function setFiles(newFiles: ProjectFile[]) {

    files.value = newFiles;

  }



  /** 自增变更版本号，通知「变更记录」面板重新拉取 git 状态（§18.7 N2）。 */

  function bumpChangesVersion() {

    changesVersion.value++;

  }



  /**

   * 展开/收起目录。展开未加载过的目录时先懒加载其直接子项（/files?path=），再展开；

   * 已加载过则直接切换，避免重复请求。

   */

  async function toggleExpand(filePath: string) {

    const node = findNode(files.value, filePath);

    if (!node || node.type !== "directory") return;

    if (!node.expanded) {

      // 先展开（即时反馈），再按需拉取子级

      node.expanded = true;

      if (!node.loaded && (!node.children || node.children.length === 0)) {

        await loadDirChildren(filePath);

      }

    } else {

      node.expanded = false;

    }

  }



  /** 在文件树中按 path 递归查找节点（懒加载后子级已写入，可逐层定位）。 */

  function findNode(items: ProjectFile[], filePath: string): ProjectFile | null {

    for (const item of items) {

      if (item.path === filePath || (!item.path && item.name === filePath)) return item;

      if (item.children && item.children.length) {

        const found = findNode(item.children, filePath);

        if (found) return found;

      }

    }

    return null;

  }



  /**

   * 懒加载某目录的子级：请求 /files?path=<相对路径>，写入对应节点 children 并标记 loaded。

   * 点开未加载过的目录时调用，实现"点文件夹才拉下级目录文件"。

   */

  async function loadDirChildren(filePath: string): Promise<ProjectFile[]> {

    const node = findNode(files.value, filePath);

    try {

      const q = _query();

      const res = await fetch(`/api/project/files?path=${encodeURIComponent(filePath)}${q ? "&" + q : ""}`, {

        headers: { ...getAuthHeaders() },

      });

      if (res.ok) {

        const data = await res.json();

        const children: ProjectFile[] = Array.isArray(data) ? data : (data?.tree ?? []);

        if (node) {

          node.children = children;

          node.loaded = true;

        }

        return children;

      }

    } catch {

      // #253（扫描 P2）：目录展开失败返回空数组会显示「空目录」，至少留下可观测日志。
      console.warn("[project] 展开目录失败（暂时返回空列表）");

    }

    return [];

  }



/**
 * 选中某文件（设置 activeFile 并加载内容）。
 * @param path 文件绝对路径
 */
  function selectFile(path: string) {

    selectedFile.value = path;

    // 问题5/§4.5.3：记录最近打开（去重 + 移到首位 + 最多 10 条）

    recentFiles.value = [path, ...recentFiles.value.filter((f) => f !== path)].slice(0, 10);

    if (!fileContent.value[path]) {

      loadFileContent(path);

    }

  }



/**
 * 更新内存中某文件的内容（编辑态，未落盘）。
 * @param path 文件绝对路径
 * @param content 新内容
 */
  function setFileContent(path: string, content: string) {

    fileContent.value[path] = content;

  }



/**
 * 保存文件内容到后端（落盘），并更新内存态。
 * @param path 文件绝对路径
 * @param content 新内容
 */
  async function saveFileContent(path: string, content: string) {

    const q = currentSessionId ? `workspaceId=${encodeURIComponent(currentSessionId)}` : "";

    const res = await fetch(`/api/project/file${q ? "?" + q : ""}`, {

      method: "PUT",

      headers: { "Content-Type": "application/json", ...getAuthHeaders() },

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

    defaultWorkspace,

    files,

    selectedFile,

    fileContent,

    fileTree,

    currentWorkspace,

    changesVersion,

    recentFiles,

    setSessionId,

    fetchDefaultWorkspace,

    loadProjectInfo,

    loadFileTree,

    loadFileContent,

    setProject,

    setFiles,

    bumpChangesVersion,

    setWorkspace,

    toggleExpand,

    selectFile,

    setFileContent,

    saveFileContent,

  };

});

