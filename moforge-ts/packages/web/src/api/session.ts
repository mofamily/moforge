/**
 * Session。
 *
 * 导出符号：SessionInfo, sessionApi。
 */
import { api } from "./client";

/**
 * 一次对话会话（即一个工作区）的元信息摘要。
 */
export interface SessionInfo {
  /** 会话唯一标识 */
  id: string;
  /** 会话名称（用户可读） */
  name: string;
  /** 该会话绑定的模型 */
  model: string;
  /** 绑定的本地项目路径（层1：agent 绑定层，一个目录一个 agent） */
  projectPath: string;
  /** 任务隔离子目录（层2：运行时隔离）；空/缺省 = 旧会话回退 projectPath */
  workspaceDir?: string;
  /** 绑定的目录级 agent ID（B 预留） */
  agentId?: string;
  /** agent 类型（B 预留，默认 default） */
  agentType?: "default" | "worker" | "planner";
  /** 累计消息数（用于侧边栏快速展示） */
  messageCount: number;
  /** 创建时间（ISO 字符串） */
  createdAt: string;
  /** 最近更新时间（ISO 字符串） */
  updatedAt: string;
}

/**
 * 会话（工作区）相关接口：列表、创建、查询、更新、删除。
 */
export const sessionApi = {
  /** #288：获取全部会话（同目录多个会话均列出，不再被工作区去重隐藏） */
  list: () => api.get<SessionInfo[]>("/workspaces/all"),
  /** #289：读取某工作空间的受信任目录（按 projectPath 隔离，跨会话共享） */
  getTrustedDirs: (projectPath: string) =>
    api.get<string[]>(`/workspaces/trusted-dirs?path=${encodeURIComponent(projectPath)}`),
  /** #289：覆盖某工作空间的受信任目录（只收绝对路径，空数组即清空） */
  setTrustedDirs: (projectPath: string, dirs: string[]) =>
    api.put<string[]>("/workspaces/trusted-dirs", { path: projectPath, dirs }),
  /** 创建新会话，可指定名称、项目路径与模型；workspaceDir 缺省由后端按 项目根+时间+slug 懒生成 */
  create: (data: { name: string; projectPath?: string; model?: string; workspaceDir?: string }) =>
    api.post<SessionInfo>("/workspaces", data),
  /** 在系统文件管理器中打开目录（层1/层2 均可）；返回 isEmpty 供前端提示空目录 */
  openInExplorer: (path: string, workspaceId?: string) =>
    api.post<{ ok: boolean; path: string; isEmpty?: boolean }>("/project/open-in-explorer", { path, workspaceId }),
  /**
   * 按目录打开工作区（幂等）：该目录已有会话则复用最近一个，否则新建。
   * 返回体附带 `reused` 标记，用于前端区分"切换到已有"还是"新建"。
   */
  open: (data: { path: string; name?: string; model?: string }) =>
    api.post<SessionInfo & { reused?: boolean }>("/workspaces/open", data),
  /** 按 id 获取单个会话详情 */
  get: (id: string) => api.get<SessionInfo>(`/workspaces/${id}`),
  /** 按 id 局部更新会话（如改名、切换模型） */
  update: (id: string, data: Partial<SessionInfo>) =>
    api.put<SessionInfo>(`/workspaces/${id}`, data),
  /** 按 id 删除会话 */
  delete: (id: string) => api.delete(`/workspaces/${id}`),
  /** #191：删除前预览（将被清理的数据量、预计耗时、不可恢复） */
  previewDelete: (id: string) => api.get<SessionDeletePreview>(`/workspaces/${id}/delete-preview`),
};

/** 删除会话的影响范围（#191）：前端用它在确认弹窗里如实告知用户 */
export interface SessionDeletePreview {
  sessionId: string;
  name: string;
  projectPath: string;
  stats: {
    messages: number;
    plans: number;
    steps: number;
    toolCalls: number;
    interrupts: number;
    traces: number;
    events: number;
    activities: number;
    summaries: number;
    trustGrants: number;
    goodThoughts: number;
    usageRows: number;
  };
  totalRows: number;
  estimatedMs: number;
  irreversible: boolean;
}
