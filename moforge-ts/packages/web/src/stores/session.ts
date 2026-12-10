/**
 * Session。
 *
 * 导出符号：useSessionStore。
 */
import { defineStore } from "pinia";
import { ref } from "vue";
import { sessionApi, type SessionInfo } from "../api/session";
import { useTimelineStore } from "./timeline";
import { getAuthHeaders } from "../api/auth";

/**
 * 把浏览器/网络层的原始错误（"Failed to fetch" 等）翻成中文人话，便于普通用户理解。
 * 详细原始错误仍会进 console，方便排查。
 */
function humanizeError(e: unknown, prefix = "出错"): string {
  if (e instanceof TypeError && /Failed to fetch|fetch failed|NetworkError|Load failed/i.test(e.message)) {
    console.warn("[session] 网络异常：", e);
    return `${prefix}：无法连接到后端服务（地址 localhost:3001）。请确认后端已启动，或刷新页面重试。`;
  }
  if (e instanceof Error) {
    console.warn("[session]", prefix, e);
    return `${prefix}：${e.message}`;
  }
  console.warn("[session]", prefix, e);
  return `${prefix}：${String(e)}`;
}

/**
 * 会话（工作区）Store — 维护会话列表与当前激活会话，并负责会话切换时的
 * 跨 store 联动（取消旧会话 WS、加载消息/任务/时间线/项目）。
 */
export const useSessionStore = defineStore("session", () => {
  const sessions = ref<SessionInfo[]>([]);
  const activeSessionId = ref<string | null>(null);
  const loading = ref(false);
  const switchError = ref<string | null>(null);

  /** 从后端拉取全部会话列表 */
  async function loadSessions() {
    loading.value = true;
    try {
      sessions.value = await sessionApi.list();
    } catch {
      // ignore
    } finally {
      loading.value = false;
    }
  }

  /** 创建新会话并立即切换为当前激活会话 */
  async function createSession(name: string, projectPath?: string, model?: string) {
    const session = await sessionApi.create({ name, projectPath, model });
    sessions.value.unshift(session);
    activeSessionId.value = session.id;
    return session;
  }

  /** 任务快照轮询定时器（§18.7 N1 切会话恢复用），store 单例共享一份 */
  let resumePollTimer: ReturnType<typeof setInterval> | null = null;

  /** 停止任务快照轮询（切换会话/任务结束时调用） */
  function stopResumePolling() {
    if (resumePollTimer) {
      clearInterval(resumePollTimer);
      resumePollTimer = null;
    }
  }

  /**
   * §18.7 N1（问题7）：切回会话后若任务仍在后台运行，按快照轮询刷新任务面板（近实时恢复进度）。
   * 后端 PlanRecorder 会持续把 task_step/task_plan 落库，这里每 2s 拉一次 getTaskState 同步进度；
   * 任务结束/暂停/取消后自动停止。用 updateStep 轻量刷新各步骤状态，避免 hydratePlan 清掉 HITL/推理等瞬态。
   */
  function startResumePolling(sessionId: string) {
    stopResumePolling();
    resumePollTimer = setInterval(async () => {
      try {
        const { chatApi } = await import("../api/chat");
        const { useTaskStore } = await import("../stores/task");
        const taskStore = useTaskStore();
        const snap = await chatApi.getTaskState(sessionId);
        // §3.1：同步服务端队列策略到队列 store（供 MessageQueuePanel 策略选择器初始化）
        try {
          const { useMessageQueueStore } = await import("../stores/messageQueue");
          useMessageQueueStore().syncServerPolicy(sessionId, snap.queuePolicy ?? "serial");
        } catch { /* 非关键 */ }
        if (snap.plan) {
          for (const s of snap.steps) {
            taskStore.updateStep(s.id, s.status, s.result_summary || undefined, s.result_summary || undefined);
          }
          const st = snap.plan.status;
          if (st === "completed") {
            taskStore.setDone();
            stopResumePolling();
          } else if (st === "failed" || st === "paused" || st === "cancelled") {
            stopResumePolling();
          }
        } else {
          stopResumePolling();
        }
      } catch {
        // 单次轮询失败静默，等待下一轮
      }
    }, 2000);
  }

  /**
   * 切换到指定会话：先取消/清理旧会话的 WebSocket，再依次加载
   * 消息、任务计划、时间线、项目信息与文件树，最后按需初始化项目。
   */
  async function switchSession(id: string) {
    switchError.value = null;
    try {
      const { useAgent } = await import("../composables/useAgent");
      const agent = useAgent();
      // 停止上一会话（若有）的任务快照轮询
      stopResumePolling();
      // §18.7 N1（问题7）：不再调用 cancelSession 取消旧会话的后端 Agent —— 原逻辑会 POST /api/chat/cancel
      // 把正在运行的任务直接杀掉，导致「切走再切回，任务被中断/丢失」。改为仅断开本地 WS（cleanupWS，
      // 不发 cancel），旧任务在后台继续运行；切回时靠 hydratePlan + 快照轮询恢复任务视图。
      agent.cleanupWS();

      activeSessionId.value = id;
      const { useChatStore } = await import("../stores/chat");
      const chatStore = useChatStore();
      const timelineStore = useTimelineStore();
      // #90：进入会话先从「非运行」基线起步，避免上一会话残留的 running/streaming 态
      // 在刷新重进 / 会话切换时误显「对话中 / 生成中」扫光条（spa 内切换尤甚）。
      agent.setRunning(false);
      chatStore.setStreaming(false);
      // #上下文持久化：切会话先复位用量（防上一会话串显），下方快照返回后再回放该会话最近一次占用
      agent.hydrateContextUsage(null);
      await chatStore.loadMessages(id);

      const { useTaskStore } = await import("../stores/task");
      const { chatApi } = await import("../api/chat");
      const taskStore = useTaskStore();
      try {
        const snapshot = await chatApi.getTaskState(id);
        // #94-修正：依据后端权威运行态快照决定初始「运行态」展示。
        // 真在后台运行的会话（snapshot.isRunning）切回/刷新即显示「Agent 运行中」；
        // 已完成会话保持「就绪」，不再闪转圈（用户反馈：切换会话应按后端真实运行态展示，
        // 而非惰性等待首个活动事件才点亮）。
        // #259（二次审查 P1-2）：queryFailed 时 isRunning/hasPendingInterrupt 是不可信降级值，
        // 不能据 false 判定「空闲」。保守起见按「可能在跑」点亮运行态，让 resumeWS + 看门狗接管。
        agent.setRunning(snapshot.queryFailed ? true : !!snapshot.isRunning);
        // #上下文持久化：回放该会话最近一次上下文占用快照（修「切回会话显示 0 / 窗口上限」）
        if (snapshot.lastContextUsage) agent.hydrateContextUsage(snapshot.lastContextUsage);
        // §3.1：同步服务端队列策略到队列 store（切会话时初始化策略选择器）
        try {
          const { useMessageQueueStore } = await import("../stores/messageQueue");
          useMessageQueueStore().syncServerPolicy(id, snapshot.queuePolicy ?? "serial");
        } catch { /* 非关键 */ }
        if (snapshot.plan) {
          taskStore.hydratePlan(
            { planId: snapshot.plan.id, status: snapshot.plan.status },
            snapshot.steps.map((s) => ({
              id: s.id,
              title: s.title,
              description: s.description || "",
              status: s.status,
              safety: s.safety,
              complexity: s.complexity,
              // #50 防御：快照字段损坏（非法 JSON）时降级为空依赖，不让整条会话恢复失败
              dependencies: s.dependencies_json
                ? (() => { try { const d = JSON.parse(s.dependencies_json); return Array.isArray(d) ? d : []; } catch { return []; } })()
                : [],
              detail: s.result_summary || undefined,
              result: s.result_summary || undefined,
              parentStepId: s.parent_step_id ?? undefined,
              depth: s.depth ?? 0,
              path: s.path ?? "",
            })),
            snapshot.simpleTaskDone ?? false
          );
        } else {
          // 无 plan 的会话：不依据后端快照恢复「简单任务·已完成」。
          // 后端 session-manager.getLatestTaskSnapshot 仅凭「会话含 >=1 条助手消息」
          // 误判 simpleTaskDone（session-manager.ts:1391），导致纯问答会话也错误显示
          // 「已完成」（用户诉求：无任务应显示空态「暂无任务」）。
          // 直接模式任务实时完成态由 useAgent 在运行结束时本地 setSimpleTaskDone(true) 维护，
          // 切会话后展示空态符合预期，不在此处恢复误判标记。
          taskStore.clear();
        }
        // §18.7 N1：切回后若任务仍在后台运行，启动快照轮询 + WS 重订阅（resume 完整版）。
        // §S1/L1：run() 直接模式（无 plan）的 HITL 中断切回后也需重建 WS → replayPendingInterrupt 恢复卡片。
        // §L7：run() 直接模式「无 plan、无挂起中断的纯运行态」切回后同样需重建 WS 实时接收流式事件刷新 UI。
        // 故判定条件在「plan 运行中」之外，补上「hasPendingInterrupt || isRunning」。轮询仅在 plan 场景启动（无 plan 无可轮询）。
        const planRunning =
          !!snapshot.plan &&
          (snapshot.plan.status === "running" || snapshot.plan.status === "pending");
        if (planRunning) startResumePolling(id);
        // #259：查询失败时无条件重建 WS（保守判定可能有挂起中断/在途运行），
        // 绝不能因三个降级的 false 就跳过 resumeWS → 界面假空闲、后台 agent 无人接管。
        if (snapshot.queryFailed || planRunning || snapshot.hasPendingInterrupt || snapshot.isRunning) {
          // 问题7/§4.7/§S1/§L7：重建 WS 连接订阅后续流式事件与挂起中断补发
          try {
            await agent.resumeWS(id);
          } catch {
            // WS 重订阅失败时快照轮询仍作为兜底
          }
        }
        timelineStore.hydrateFromHistory(id, chatStore.messages, snapshot);

        // #36 修复：hydratePlan 内部会调 clearTransient()，清空 roundSummaries / summary；
        // 而「本轮对话总结」原本只由 ChatPanelV3 的 activity.load **异步**回填 —— 两者竞态时可能被清掉，
        // 表现为「切回会话后总结卡消失」。这里在同一流程内**顺序**地再回填一次执行流 + 逐轮总结，
        // 保证 clear → fill 的先后确定（后续 ChatPanelV3 的重复回填是幂等的，不会造成回退）。
        try {
          const { useActivityStore } = await import("../stores/activity");
          await useActivityStore().load(id);
        } catch {
          /* 回填失败不阻断切会话 */
        }
      } catch {
        taskStore.clear();
        timelineStore.hydrateFromHistory(id, chatStore.messages, { plan: null, steps: [], toolCalls: [] });
      }

      const { useProjectStore } = await import("../stores/project");
      const projectStore = useProjectStore();
      projectStore.setSessionId(id);

      const sessionMeta = await sessionApi.get(id);

      if (sessionMeta.projectPath && projectStore.rootPath !== sessionMeta.projectPath) {
        try {
          const initRes = await fetch("/api/project/init", {
            method: "POST",
            headers: { "Content-Type": "application/json", ...getAuthHeaders() },
            body: JSON.stringify({ path: sessionMeta.projectPath, workspaceId: id }),
          });
          if (initRes.ok) {
            const data = await initRes.json();
            projectStore.setProject(data.rootPath, data.name, data.type);
            projectStore.setFiles(data.files || []);
            return;
          }
          switchError.value = `项目初始化失败（HTTP ${initRes.status}）：${
            initRes.status === 404 ? "后端未实现 /api/project/init 接口，请升级后端" : "请检查后端日志"
          }`;
        } catch (e) { switchError.value = humanizeError(e, "项目初始化失败"); }
      }

      await projectStore.loadProjectInfo(id);
      if (projectStore.rootPath) {
        await projectStore.loadFileTree();
      }
    } catch (e) {
      switchError.value = humanizeError(e, "切换会话失败");
    }
  }

  /**
   * 删除会话，若删除的是当前激活会话则回退到列表首项。
   * #281：删当前会话必须先清空对话区——否则首项 loadMessages 是异步的，
   * 空窗期对话区仍显示已删会话的旧消息；若无首项（删到空列表）则旧消息永久残留。
   */
  async function deleteSession(id: string) {
    await sessionApi.delete(id);
    const wasActive = activeSessionId.value === id;
    sessions.value = sessions.value.filter((s) => s.id !== id);
    if (wasActive) {
      const nextId = sessions.value[0]?.id ?? null;
      try {
        const { useChatStore } = await import("../stores/chat");
        const chatStore = useChatStore();
        chatStore.clearMessages(); // 先清空，杜绝旧会话消息残留/闪烁
        activeSessionId.value = nextId;
        if (nextId) await chatStore.loadMessages(nextId);
      } catch {
        activeSessionId.value = nextId;
      }
    }
  }

  /** 按 id 重命名会话并同步更新本地列表 */
  async function updateSessionName(id: string, name: string) {
    const updated = await sessionApi.update(id, { name });
    const idx = sessions.value.findIndex((s) => s.id === id);
    if (idx !== -1) sessions.value[idx] = updated;
  }

  /** #1209-2：按 id 从后端刷新单条会话元信息（消息数/更新时间），避免侧栏长期显示 0 条。 */
  async function refreshSessionMeta(id: string) {
    try {
      const meta = await sessionApi.get(id);
      const idx = sessions.value.findIndex((s) => s.id === id);
      if (idx >= 0) sessions.value[idx] = meta;
    } catch { /* 单条刷新失败不影响主流程 */ }
  }

  /** 让指定会话的消息计数 +1（发送/接收消息后调用，用于侧边栏展示） */
  function incrementMessageCount(id: string) {
    const session = sessions.value.find((s) => s.id === id);
    if (session) session.messageCount++;
  }

  return {
    sessions,
    activeSessionId,
    loading,
    switchError,
    loadSessions,
    createSession,
    switchSession,
    deleteSession,
    updateSessionName,
    incrementMessageCount,
    refreshSessionMeta,
  };
});
