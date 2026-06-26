import { api } from "./client";

export interface ProviderConfig {
  id: string;
  name: string;
  baseURL: string;
  apiKey: string;
  model: string;
  description?: string;
}

export interface AppConfig {
  providers: ProviderConfig[];
  activeProvider: string;
  maxTurns: number;
  toolTimeout: number;
  fontSize: number;
  theme: "dark" | "light";
}

export const configApi = {
  get: () => api.get<AppConfig>("/config"),
  update: (data: Partial<AppConfig>) => api.put<AppConfig>("/config", data),
};
