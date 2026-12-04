/**
 * useTaskMigration —— V3 任务数据迁移 / 清理辅助（D17 / D3）。
 *
 * 历史任务（taskMeta）仅存于前端内存，刷新后若会话已被删除则会产生无法定位的
 * 「幽灵任务」。本模块在应用启动 / 切换会话后调用 cleanupInvalidTasks，
 * 依据当前真实会话列表剔除无效任务，保持侧边栏与数据的清爽一致。
 */
import { useTaskMetaStore } from "../stores/taskMeta";
import { useSessionStore } from "../stores/session";

/**
 * 清理无效任务：移除 sessionId 为空或不在现有会话列表中的任务。
 *
 * @returns 被移除的任务数量
 */
export function cleanupInvalidTasks(): number {
  const taskMetaStore = useTaskMetaStore();
  const sessionStore = useSessionStore();
  const validIds = sessionStore.sessions.map((s) => s.id);
  return taskMetaStore.cleanupInvalidTasks(validIds);
}
