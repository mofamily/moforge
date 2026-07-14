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
  /** 绑定的本地项目路径 */
  projectPath: string;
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
  /** 获取全部会话列表 */
  list: () => api.get<SessionInfo[]>("/workspaces"),
  /** 创建新会话，可指定名称、项目路径与模型 */
  create: (data: { name: string; projectPath?: string; model?: string }) =>
    api.post<SessionInfo>("/workspaces", data),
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
};
