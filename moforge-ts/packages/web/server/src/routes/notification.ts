// 创建时间：2026-11-12 01:16:31 · #220 系统通知历史路由：记录/列表/已读/清空（铃铛中心数据源）
import { Router } from "express";
import { getSessionManager, type NotificationLevel } from "@moforge/core";

/**
 * 系统通知路由（#220）。
 *
 * 任务终态（成功/失败/取消/断连）由前端编排层 POST 落库，铃铛中心 GET 回看，
 * 点击项标记已读并直达会话。记录与 OS 弹窗解耦：本路由只负责持久化历史，
 * 是否弹系统通知由前端按设置门控。
 */
export const notificationRouter: Router = Router();

const sessionManager = getSessionManager();

const LEVELS: NotificationLevel[] = ["success", "error", "warn", "info"];

/** GET /?limit= — 最近 N 条通知 + 未读数（铃铛角标）。 */
notificationRouter.get("/", (req, res) => {
  try {
    const limit = Number(req.query.limit) || 50;
    const items = sessionManager.listNotifications(limit);
    const unread = sessionManager.unreadNotificationCount();
    res.json({ items, unread });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || "list notifications failed" });
  }
});

/** POST / — 记录一条通知。body: { sessionId, level, title, body? } */
notificationRouter.post("/", (req, res) => {
  try {
    const b = req.body || {};
    const sessionId = typeof b.sessionId === "string" ? b.sessionId : "";
    const title = typeof b.title === "string" ? b.title.trim() : "";
    const level = LEVELS.includes(b.level) ? (b.level as NotificationLevel) : "info";
    const body = typeof b.body === "string" ? b.body : "";
    if (!sessionId || !title) {
      return res.status(400).json({ error: "sessionId 与 title 为必填" });
    }
    const item = sessionManager.addNotification({ sessionId, level, title, body });
    res.json({ item });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || "add notification failed" });
  }
});

/** POST /read-all — 全部标记已读（静态路径先于 /:id/read 注册，避免被参数路由吞掉）。 */
notificationRouter.post("/read-all", (_req, res) => {
  try {
    const changed = sessionManager.markAllNotificationsRead();
    res.json({ success: true, changed });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || "mark all read failed" });
  }
});

/** POST /:id/read — 标记单条已读。 */
notificationRouter.post("/:id/read", (req, res) => {
  try {
    const ok = sessionManager.markNotificationRead(req.params.id);
    res.json({ success: ok });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || "mark read failed" });
  }
});

/** DELETE /:id — 删除单条通知。 */
notificationRouter.delete("/:id", (req, res) => {
  try {
    const ok = sessionManager.deleteNotification(req.params.id);
    res.json({ success: ok });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || "delete notification failed" });
  }
});

/** DELETE / — 清空全部通知。 */
notificationRouter.delete("/", (_req, res) => {
  try {
    const changed = sessionManager.clearNotifications();
    res.json({ success: true, changed });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || "clear notifications failed" });
  }
});