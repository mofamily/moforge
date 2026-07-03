import { api } from "./client";

export interface SessionInfo {
  id: string;
  name: string;
  model: string;
  projectPath: string;
  messageCount: number;
  createdAt: string;
  updatedAt: string;
}

export const sessionApi = {
  list: () => api.get<SessionInfo[]>("/workspaces"),
  create: (data: { name: string; projectPath?: string; model?: string }) =>
    api.post<SessionInfo>("/workspaces", data),
  get: (id: string) => api.get<SessionInfo>(`/workspaces/${id}`),
  update: (id: string, data: Partial<SessionInfo>) =>
    api.put<SessionInfo>(`/workspaces/${id}`, data),
  delete: (id: string) => api.delete(`/workspaces/${id}`),
};
