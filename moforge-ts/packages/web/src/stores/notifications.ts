// 创建时间：2026-11-12 01:16:31 · #220 系统通知 store：历史持久化 + 终态记录 + OS 弹窗编排（记录与弹窗解耦）
import { defineStore } from "pinia";
import { ref, computed } from "vue";
import { ElNotification } from "element-plus";
import { notificationsApi, type NotificationItem, type NotificationLevel } from "../api/notifications";
import { useSettingsStore } from "./settings";
import { useSessionStore } from "./session";

/**
 * 系统通知 Store（#220）。
 *
 * 职责：
 * - 历史持久化：任务终态结果经后端 notifications 表落库，铃铛中心回看、点击直达会话；
 * - OS 弹窗编排：桌面走原生桥（Electron Notification），Web 走浏览器 Notification API；
 * - 记录与弹窗解耦：总开关开启即记录全部终态（历史完整），弹窗再按「成功/失败开关 + 仅后台」选择性触发。
 */
export const useNotificationsStore = defineStore("notifications", () => {
  const items = ref<NotificationItem[]>([]);
  const unread = ref(0);
  const loaded = ref(false);

  /** 去重：同一 run（assistantId）只通知一次，防看门狗静默收敛后迟到 done 二次弹窗。 */
  const notifiedRuns = new Set<string>();

  /** 未读数（铃铛角标）。 */
  const unreadCount = computed(() => unread.value);
  /** 是否有未读的失败级通知（角标红色高亮）。 */
  const hasErrorUnread = computed(() => items.value.some((n) => !n.read && n.level === "error"));

  /** 拉取历史 + 未读数（铃铛挂载时调用）。 */
  async function load() {
    try {
      const res = await notificationsApi.list(50);
      items.value = res.items;
      unread.value = res.unread;
      loaded.value = true;
    } catch (e) {
      console.error("[notifications] 加载通知历史失败", e);
    }
  }

  /**
   * 记录一条终态通知并按设置弹 OS 弹窗。
   * @param opts.runKey 本轮助手消息 id，用于去重（空串则不去重）
   */
  async function recordRunResult(opts: {
    runKey: string;
    sessionId: string;
    level: NotificationLevel;
    title: string;
    body?: string;
    /** #1210 审查：HITL 授权等需人工介入的通知绕过成功/失败分级开关，只受总开关控制 */
    bypassLevelGate?: boolean;
    /** #1210：HITL 授权/提问「需要用户决策」——前台走页面内提示、后台走系统通知（区别于终态通知） */
    onDemand?: boolean;
  }) {
    const settings = useSettingsStore().settings;
    // #253（扫描 P1-4）：总开关只控制 OS 弹窗，不控制「通知历史」落库。
    // 旧实现在 notificationsEnabled=false 时直接 return，铃铛中心连历史都看不到，
    // 与本文件顶部「记录与弹窗解耦」契约矛盾；终态历史属于审计数据，必须始终记录。
    if (opts.runKey) {
      if (notifiedRuns.has(opts.runKey)) return;
      notifiedRuns.add(opts.runKey);
      if (notifiedRuns.size > 500) notifiedRuns.clear();
    }
    const body = opts.body ?? "";

    // 1) 记录（best-effort：落库失败仍尝试弹窗，并留错误日志）
    try {
      const res = await notificationsApi.add({
        sessionId: opts.sessionId,
        level: opts.level,
        title: opts.title,
        body,
      });
      items.value.unshift(res.item);
      if (items.value.length > 200) items.value.length = 200;
      unread.value += 1;
    } catch (e) {
      console.error("[notifications] 记录通知失败", e);
    }

    // 2) 弹窗门控：总开关 + 成功/失败分级开关；历史记录在步骤 1 已完成，不受这里影响。
    const gate = settings.notificationsEnabled &&
      (opts.bypassLevelGate || (opts.level === "success" ? settings.notifyOnSuccess : settings.notifyOnFailure));
    if (!gate) return;
    popup(
      opts.title,
      body,
      opts.sessionId,
      opts.onDemand ? false : (settings.notifyOnlyWhenBackground ?? true),
      !!opts.onDemand,
    );
  }

  /** #1209-7：HITL 授权请求通知。runKey 用 interruptId 去重，同一张卡不重复弹。 */
  async function recordApprovalRequest(opts: {
    interruptId: string;
    sessionId: string;
    title: string;
    body?: string;
  }) {
    return recordRunResult({
      runKey: `hitl:${opts.interruptId}`,
      sessionId: opts.sessionId,
      level: "warn",
      title: opts.title,
      body: opts.body,
      bypassLevelGate: true,
      onDemand: true,
    });
  }

  /** OS 弹窗：桌面走原生桥（焦点判定在主进程），Web 走浏览器 Notification（焦点判定在此）。 */
  function popup(
    title: string,
    body: string,
    sessionId: string,
    onlyWhenBackground: boolean,
    onDemand = false,
  ) {
    // #1210：需要用户决策的通知（HITL 授权/提问）——
    // 前台（用户正看着页面）：页面内 ElNotification 即可，不打扰到 OS 桌面；
    // 后台（用户切到别的标签/应用）：必须走 OS 系统通知，否则用户在别处根本不知道墨坊在等他。
    const focused = typeof document !== "undefined" && document.hasFocus();
    if (onDemand && focused) {
      ElNotification({
        title,
        message: body || "请在墨坊中查看并处理",
        type: "warning",
        duration: 0, // 需用户决策，不自动消失
      });
      return;
    }
    const bridge = window.moforgeDesktop;
    if (bridge?.isDesktop) {
      // onDemand + 后台：忽略 onlyWhenBackground，强制弹 OS 通知
      bridge.notify({ title, body, sessionId, onlyWhenBackground: onDemand ? false : onlyWhenBackground });
      return;
    }
    if (typeof Notification === "undefined") return;
    if (onlyWhenBackground && focused) return;
    if (Notification.permission !== "granted") return;
    try {
      const n = new Notification(title, { body });
      n.onclick = () => {
        window.focus();
        if (sessionId) void useSessionStore().switchSession(sessionId);
        n.close();
      };
    } catch (e) {
      console.error("[notifications] 浏览器通知弹窗失败", e);
    }
  }

  /** 标记单条已读（乐观更新 + 后端同步）。 */
  async function markRead(id: string) {
    const it = items.value.find((n) => n.id === id);
    if (it && !it.read) {
      it.read = true;
      unread.value = Math.max(0, unread.value - 1);
    }
    try {
      await notificationsApi.markRead(id);
    } catch (e) {
      console.error("[notifications] 标记已读失败", e);
    }
  }

  /** 全部标记已读。 */
  async function markAllRead() {
    items.value.forEach((n) => (n.read = true));
    unread.value = 0;
    try {
      await notificationsApi.markAllRead();
    } catch (e) {
      console.error("[notifications] 全部已读失败", e);
    }
  }

  /** 删除单条。 */
  async function remove(id: string) {
    const it = items.value.find((n) => n.id === id);
    if (it && !it.read) unread.value = Math.max(0, unread.value - 1);
    items.value = items.value.filter((n) => n.id !== id);
    try {
      await notificationsApi.remove(id);
    } catch (e) {
      console.error("[notifications] 删除通知失败", e);
    }
  }

  /** 清空全部。 */
  async function clear() {
    items.value = [];
    unread.value = 0;
    try {
      await notificationsApi.clear();
    } catch (e) {
      console.error("[notifications] 清空通知失败", e);
    }
  }

  /**
   * 请求浏览器通知授权（设置页「启用通知」开关的 user-gesture 中调用）。
   * 桌面端无需浏览器授权，直接视为 granted；不支持的环境返回 unsupported。
   */
  async function requestWebPermission(): Promise<NotificationPermission | "unsupported"> {
    if (window.moforgeDesktop?.isDesktop) return "granted";
    if (typeof Notification === "undefined") return "unsupported";
    if (Notification.permission === "granted") return "granted";
    try {
      return await Notification.requestPermission();
    } catch (e) {
      console.error("[notifications] 请求通知授权失败", e);
      return Notification.permission;
    }
  }

  // 桌面点击 OS 通知 → 主进程 IPC 导航到对应会话（pinia 单例，setup 仅执行一次）
  window.moforgeDesktop?.onNavigateSession?.((sid: string) => {
    if (sid) void useSessionStore().switchSession(sid);
  });

  return {
    items,
    unread,
    unreadCount,
    hasErrorUnread,
    loaded,
    load,
    recordRunResult,
    recordApprovalRequest,
    markRead,
    markAllRead,
    remove,
    clear,
    requestWebPermission,
  };
});