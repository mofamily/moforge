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
  list: () => api.get<SessionInfo[]>("/sessions"),
  create: (data: { name: string; projectPath?: string; model?: string }) =>
    api.post<SessionInfo>("/sessions", data),
  get: (id: string) => api.get<SessionInfo>(`/sessions/${id}`),
  update: (id: string, data: Partial<SessionInfo>) =>
    api.put<SessionInfo>(`/sessions/${id}`, data),
  delete: (id: string) => api.delete(`/sessions/${id}`),
};
