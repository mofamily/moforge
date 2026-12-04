// 创建时间：2026-11-12 01:16:31 · #220 系统通知历史接口：记录/列表/已读/清空（铃铛中心数据源）
import { api } from "./client";

/** 通知级别：success 成功 / error 失败 / warn 取消等中性告警 / info 普通。 */
export type NotificationLevel = "success" | "error" | "warn" | "info";

/** 一条系统通知（任务终态结果），与后端 NotificationRow 同形。 */
export interface NotificationItem {
  id: string;
  sessionId: string;
  level: NotificationLevel;
  title: string;
  body: string;
  read: boolean;
  createdAt: string;
}

/** 记录通知的入参（id/createdAt/read 由后端生成）。 */
export interface NotificationInput {
  sessionId: string;
  level: NotificationLevel;
  title: string;
  body?: string;
}

/**
 * 系统通知接口（#220）：铃铛中心的历史数据源。
 * 记录与 OS 弹窗解耦——本接口只持久化历史，弹窗由前端按设置门控。
 */
export const notificationsApi = {
  /** 最近 N 条通知 + 未读数 */
  list: (limit = 50) =>
    api.get<{ items: NotificationItem[]; unread: number }>(`/notifications?limit=${limit}`),
  /** 记录一条通知，返回后端生成的完整行 */
  add: (data: NotificationInput) => api.post<{ item: NotificationItem }>("/notifications", data),
  /** 标记单条已读 */
  markRead: (id: string) => api.post<{ success: boolean }>(`/notifications/${id}/read`, {}),
  /** 全部标记已读 */
  markAllRead: () => api.post<{ success: boolean }>("/notifications/read-all", {}),
  /** 删除单条 */
  remove: (id: string) => api.delete<{ success: boolean }>(`/notifications/${id}`),
  /** 清空全部 */
  clear: () => api.delete<{ success: boolean }>("/notifications"),
};