import { computed } from "vue";
import { useChatStore } from "../stores/chat";
import { useAgent } from "./useAgent";

/**
 * 应用内通知中心（共享状态源）。
 *
 * #通知迁移：把原 RightPanelV3 顶部通知条的数据逻辑抽为共享 composable，
 * 消费方改为 StatusBar 的铃铛按钮（角标 + 弹出列表），右侧面板不再重复展示——
 * 通知属于全局状态（工具调用动态 + Agent 执行错误），放状态栏比占右侧面板一整条更省空间。
 *
 * 数据来源：
 * - chatStore.activeToolCalls：工具调用动态（running / awaiting_approval / error）；
 * - agent.error：Agent 执行错误（含收敛误报修复后的真实错误）。
 */
export interface AppNotification {
  id: string;
  level: "info" | "warn" | "error";
  title: string;
  desc: string;
}

export function useNotifications() {
  const chatStore = useChatStore();
  const agent = useAgent();

  const notifications = computed<AppNotification[]>(() => {
    const list: AppNotification[] = [];
    for (const t of chatStore.activeToolCalls) {
      list.push({
        id: `tc-${t.id}`,
        level: t.status === "error" ? "error" : t.status === "awaiting_approval" ? "warn" : "info",
        title: `工具: ${t.name}`,
        desc: `状态: ${t.status}`,
      });
    }
    if (agent.error.value) {
      list.push({ id: "err", level: "error", title: "执行错误", desc: agent.error.value });
    }
    return list;
  });

  /** 错误级通知数（角标红色高亮用） */
  const errorCount = computed(() => notifications.value.filter((n) => n.level === "error").length);

  return { notifications, errorCount };
}
