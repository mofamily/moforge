/**
 * useAgent - Web 版 Agent 通信钩子
 *
 * 通过 HTTP POST /api/chat/send 发起 Agent 请求，
 * 通过 WebSocket /ws/chat 接收实时事件流。
 */
import { ref, readonly } from "vue";
import { useChatStore } from "../stores/chat";
import { useSettingsStore } from "../stores/settings";
import { useSessionStore } from "../stores/session";
import { useProjectStore } from "../stores/project";
import { useTaskStore } from "../stores/task";
import { useTimelineStore } from "../stores/timeline";
import { createChatWS } from "../api/chat";
import type { WSMessage, ChatInputImage, VisionContent, InterruptResponse } from "../types";
import type { ToolResult } from "@ai-tool/core";

// 模块级共享状态 — 确保所有 useAgent 实例访问同一个 WS 连接和计时器
let currentWS: ReturnType<typeof createChatWS> | null = null;
let elapsedTimer: ReturnType<typeof setInterval> | null = null;
/** 是否就绪（可作为初始态展示） */
const sharedIsReady = ref(true);
/** 是否有 Agent 任务正在运行 */
const sharedIsRunning = ref(false);
/** 任务已运行时长（秒），由计时器累加 */
const sharedElapsed = ref(0);
/** 当前正在执行的工具名称（用于状态栏展示） */
const sharedActiveToolName = ref("");
/** 当前工具状态（running / awaiting_approval 等） */
const sharedActiveToolStatus = ref("");
/** 全局错误信息（展示给用户并转为人话提示） */
const sharedError = ref<string | null>(null);
/** 上下文用量统计（P2-7）：由 context_hint/context_usage 事件累积更新 */
const sharedContextUsage = ref<{
  /** 历史对话占用的 token */
  historyTokens: number;
  /** 本次检索召回注入的 token */
  retrievedTokens: number;
  /** 系统提示等固定上下文 token */
  contextTokens: number;
  /** 合计（≈ 单轮 prompt token） */
  totalTokens: number;
  /** 召回的历史轮次数量 */
  retrievedTurns: number;
  /** 召回涉及的话题 */
  topics: string[];
}>({
  historyTokens: 0,
  retrievedTokens: 0,
  contextTokens: 0,
  totalTokens: 0,
  retrievedTurns: 0,
  topics: [],
});
/** 是否正在自动重连（#113） */
const sharedReconnecting = ref(false);
/** 当前重连尝试次数（#113，用于提示条展示） */
const sharedReconnectAttempt = ref(0);
/** 最近一次用户消息内容（V3 重新生成功能使用） */
const sharedLastUserMessage = ref("");
/** 本会话「记住的授权」列表（§4.8.2 信任管理面板） */
const sharedTrustGrants = ref<Array<{ id: string; toolName: string; riskClass: string; grantedAt: string; expiresAt: string | null }>>([]);

export function useAgent() {
  const isReady = sharedIsReady;
  const isRunning = sharedIsRunning;
  const elapsed = sharedElapsed;
  const activeToolName = sharedActiveToolName;
  const activeToolStatus = sharedActiveToolStatus;
  const error = sharedError;
  const chatStore = useChatStore();
  const settingsStore = useSettingsStore();
  const sessionStore = useSessionStore();
  const projectStore = useProjectStore();
  const taskStore = useTaskStore();
  const timelineStore = useTimelineStore();

  /** 启动运行时长计时器（每 100ms 累加 0.1s） */
  function startElapsedTimer() {
    elapsed.value = 0;
    elapsedTimer = setInterval(() => { elapsed.value += 0.1; }, 100);
  }

  /** 停止并释放时长计时器 */
  function stopElapsedTimer() {
    if (elapsedTimer) {
      clearInterval(elapsedTimer);
      elapsedTimer = null;
    }
  }

  /** 将共享状态置为就绪（初始化入口） */
  function initialize() {
    isReady.value = true;
  }

  /**
   * 确保存在一个有效会话 id：若无激活会话则新建，并始终用该 session
   * 重新初始化工作空间，保证后端 workspaceMap 收录本 session 及其文件树。
   *
   * @returns 当前会话 id
   */
  async function ensureSessionId(): Promise<string> {
    let sessionId = sessionStore.activeSessionId;
    if (!sessionId) {
      const provider = settingsStore.activeProvider;
      const session = await sessionStore.createSession(
        `会话 ${(sessionStore.sessions.length || 0) + 1}`,
        projectStore.rootPath || "/workspace",
        provider?.model || "unknown",
      );
      sessionId = session.id;
    }

    projectStore.setSessionId(sessionId);

    // 始终用新 session 重新关联工作空间，确保后端 workspaceMap 收录本 session
    const wsPath = projectStore.rootPath || "/workspace";
    try {
      const initRes = await fetch("/api/project/init", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ path: wsPath, workspaceId: sessionId }),
      });
      if (initRes.ok) {
        const data = await initRes.json();
        projectStore.setProject(data.rootPath || wsPath, data.name || "workspace", data.type || "unknown");
        projectStore.setFiles(data.files || []);
      }
    } catch { /* ignore */ }
    projectStore.loadFileTree();

    return sessionId;
  }

  /**
   * 发送一条用户消息并启动 Agent：校验配置后写入消息、建立 WebSocket、
   * 接收实时事件流，待连接就绪再发 HTTP 请求。
   *
   * @param content 文本消息内容
   * @param images 可选的多模态图片输入
   */
  async function sendMessage(content: string, images?: ChatInputImage[]) {
    if (isRunning.value) return;

    const provider = settingsStore.activeProvider;
    if (!provider) {
      error.value = "请先在设置中配置模型";
      return;
    }
    if (!provider.apiKey) {
      error.value = "请先在设置中配置 API Key";
      return;
    }

    const messageContent: string | VisionContent[] = images && images.length > 0
      ? [
          { type: "text" as const, text: content },
          ...images.map((img): VisionContent => ({
            type: "image_url",
            image_url: { url: img.dataUrl, detail: "auto" },
          })),
        ]
      : content;

    const sessionId = await ensureSessionId();

    // 首次对话时，自动用第一条用户消息的前几个字更新会话名称
    const currentSession = sessionStore.sessions.find((s) => s.id === sessionId);
    if (currentSession && /^会话 \d+$/.test(currentSession.name)) {
      const titleText = content.trim().replace(/\s+/g, " ").slice(0, 20);
      if (titleText) {
        sessionStore.updateSessionName(sessionId, titleText);
      }
    }

    chatStore.addMessage({
      role: "user",
      content,
      images: images?.map((img) => ({ dataUrl: img.dataUrl })),
    });
    sharedLastUserMessage.value = content;
    const userMessage = chatStore.messages[chatStore.messages.length - 1];
    if (userMessage) {
      timelineStore.setSession(sessionId);
      timelineStore.upsertMessage(userMessage);
    }
    chatStore.setStreaming(true);
    isRunning.value = true;
    startElapsedTimer();
    activeToolName.value = "";
    activeToolStatus.value = "";
    // 新一轮对话：清空上一次任务的计划/步骤/思考/总结/中断等临时态，待新事件逐个重建
    taskStore.clear();
    error.value = null;
    sharedReconnecting.value = false;
    sharedReconnectAttempt.value = 0;
    sharedContextUsage.value = {
      historyTokens: 0,
      retrievedTokens: 0,
      contextTokens: 0,
      totalTokens: 0,
      retrievedTurns: 0,
      topics: [],
    };

    const assistantId = chatStore.addMessage({
      role: "assistant",
      content: "",
      streaming: true,
    });
    const assistantMessage = chatStore.messages.find((message) => message.id === assistantId);
    if (assistantMessage) {
      timelineStore.upsertMessage(assistantMessage);
      timelineStore.setMessageStreaming(assistantId, true);
    }

    currentWS = createChatWS(sessionId);

    currentWS.onEvent((msg: WSMessage) => {
      switch (msg.type) {
        case "connected":
          // WebSocket ready - no action needed, wsReady promise resolves
          sharedReconnecting.value = false;
          sharedReconnectAttempt.value = 0;
          break;
        case "reconnecting":
          // #113 自动重连中：提示用户等待，不重置运行态（Agent 仍在服务端执行）
          sharedReconnecting.value = true;
          sharedReconnectAttempt.value = (msg.attempt as number) || 0;
          break;
        case "context_hint":
          // P2-7 / P1-4 上下文提示：累积召回轮次与话题
          if (msg.hint) {
            sharedContextUsage.value.retrievedTurns = msg.hint.turnCount || 0;
            if (msg.hint.topics?.length) {
              const merged = [...sharedContextUsage.value.topics];
              for (const t of msg.hint.topics) {
                if (!merged.includes(t)) merged.push(t);
              }
              sharedContextUsage.value.topics = merged.slice(0, 8);
            }
          }
          break;
        case "context_usage":
          // P2-7 上下文用量统计：按来源拆分的 token 估算
          if (msg.usage) {
            sharedContextUsage.value = { ...sharedContextUsage.value, ...msg.usage };
          }
          break;
        case "plan_resplit":
          // #113 计划动态调整：合并新步骤到任务面板，不清空已完成步骤
          if (msg.steps && msg.steps.length > 0) {
            taskStore.mergePlanSteps(msg.steps.map((s: any) => ({
              id: s.id,
              title: s.title,
              description: s.description,
              status: s.status || "pending",
              safety: s.safety,
              complexity: s.complexity,
              dependencies: s.dependencies,
              parentStepId: s.parentStepId ?? null,
              depth: s.depth ?? 0,
              path: s.path ?? "",
            })));
            chatStore.addMessage({
              role: "system",
              content: `🔁 计划已动态调整（${msg.steps.length} 步）：${msg.reason || "根据实际执行情况重新分解"}`,
            });
          }
          break;
        case "text":
          // 过滤后端自动重试的提示文本（如「[重试 N/M，等待 Xs...]」），
          // 这类噪声不应刷到对话区；右栏任务面板仍保留步骤级重试详情。
          if (!isRetryNoise(msg.content || "")) {
            chatStore.appendContent(assistantId, msg.content || "");
            if (msg.content) {
              timelineStore.appendAssistantText(assistantId, msg.content);
            }
          }
          break;
        case "tool_start":
          {
            const tcId = msg.toolCallId || crypto.randomUUID();
            const needsApproval = msg.requiresApproval || false;
            const tName = msg.toolName || "未知工具";
            activeToolName.value = tName;
            activeToolStatus.value = needsApproval ? "awaiting_approval" : "running";
            chatStore.addActiveToolCall({
              id: tcId,
              name: tName,
              params: msg.params,
              riskLevel: msg.riskLevel || "safe",
              requiresApproval: needsApproval,
              status: needsApproval ? "awaiting_approval" : "running",
            });
            const stepId = msg.stepId || timelineStore.getRunningStepId();
            if (stepId) {
              timelineStore.startToolCall(stepId, tcId, tName, msg.params);
            }
          }
          break;
        case "tool_end":
          if (msg.toolCallId) {
            const result = msg.result as ToolResult;
            const success = result?.success === false ? false : true;
            chatStore.updateActiveToolCall(msg.toolCallId, {
              status: success ? "success" : "error",
              result: msg.result,
            });
            timelineStore.finishToolCall(msg.toolCallId, {
              success,
              output: typeof result?.output === "string"
                ? result.output
                : typeof result === "string"
                  ? result
                  : JSON.stringify(result),
              error: typeof result?.error === "string" ? result.error : undefined,
            });
            setTimeout(() => chatStore.removeActiveToolCall(msg.toolCallId!), 3000);
          }
          {
            const result = msg.result as ToolResult;
            const success = result?.success !== false;
            const output = typeof result?.output === "string"
              ? result.output
              : typeof result === "string"
                ? result
                : JSON.stringify(result);
            const errorText = typeof result?.error === "string" ? result.error : undefined;
            chatStore.addToolResult(assistantId, msg.toolName || "", {
              success,
              output: success ? output : undefined,
              error: success ? undefined : (errorText || output),
            }, msg.stepId ? {
              stepId: msg.stepId,
              stepTitle: msg.stepDescription,
              stepIndex: msg.stepIndex,
              toolCallId: msg.toolCallId,
            } : { toolCallId: msg.toolCallId });
          }
          break;
        case "confirm_required":
          {
            const toolName = msg.toolName || "";
            chatStore.setPendingConfirmation({
              confirmId: msg.confirmId || "",
              message: msg.message || "",
              toolName,
              riskLevel: msg.riskLevel,
            });
            activeToolStatus.value = "awaiting_approval";
            // 将正在运行的工具标记为等待确认
            if (toolName) {
              const matchingTool = chatStore.activeToolCalls.find(
                (t) => t.name === toolName && t.status !== "success" && t.status !== "error"
              );
              if (matchingTool) {
                chatStore.updateActiveToolCall(matchingTool.id, {
                  status: "awaiting_approval",
                });
              }
            } else {
              // 兜底：如果 toolName 未提取到，将最近一个 running 的工具标记为等待确认
              const lastRunning = [...chatStore.activeToolCalls].reverse().find(
                (t) => t.status === "running"
              );
              if (lastRunning) {
                chatStore.updateActiveToolCall(lastRunning.id, {
                  status: "awaiting_approval",
                });
              }
            }
          }
          break;
        case "error":
          {
            const friendlyMsg = friendlyErrorMessage(msg.message || "未知错误");
            error.value = friendlyMsg;
            chatStore.addMessage({
              role: "system",
              content: friendlyMsg,
            });
            chatStore.updateMessage(assistantId, { streaming: false });
          timelineStore.setMessageStreaming(assistantId, false);
            chatStore.setStreaming(false);
            isRunning.value = false;
            if (!taskStore.plan?.planId) {
              currentWS?.close();
              currentWS = null;
            }
          }
          break;
        case "task_plan":
          if (msg.steps && msg.steps.length > 0) {
            // 类型化接收（TaskPlanStep，§4.1.1），消灭 as any
            taskStore.setPlan(msg.planId || "");
            taskStore.setPlanSteps(msg.steps);
            // 时间线保留轻量步骤索引（id/index/title/status）
            timelineStore.ensurePlanSteps(msg.planId || "", msg.steps.map((s) => ({
              id: s.id,
              index: s.index,
              title: s.title,
              status: s.status || "pending",
            })));
          }
          break;
        case "thinking":
          // G1 深度思考/规划推理：phase='plan' 累积到 'plan' 键，phase='step' 累积到 stepId 键（§4.3.5）
          taskStore.setThinking(msg.phase || "step", msg.content || "", msg.stepId);
          break;
        case "interrupt":
          // HITL 统一中断-恢复（§4.6）：存入 store 由 InterruptCard 渲染，用户操作后回传 interrupt_result
          if (msg.interruptId) {
            taskStore.setInterrupt({
              interruptId: msg.interruptId,
              stepId: msg.stepId,
              planId: msg.planId,
              kind: msg.kind || "confirm",
              title: msg.title || "需要你的确认",
              message: msg.message,
              options: msg.options,
              allowCustom: msg.allowCustom,
              mask: msg.mask,
              placeholder: msg.placeholder,
              impact: msg.impact,
              riskLevel: (msg.riskLevel as "safe" | "risky" | "dangerous" | undefined) || undefined,
            });
            activeToolStatus.value = "awaiting_approval";
          }
          break;
        case "task_plan_confirm":
          taskStore.setPlanConfirming(true, {
            stepsCount: msg.stepsCount || 0,
            pendingCount: msg.pendingCount || 0,
            pendingSteps: msg.pendingSteps || [],
          });
          // 缓解“一步卡三步”误判：确认框在右侧面板，聊天区给出引导提示
          chatStore.addMessage({
            role: "system",
            content: `⚠️ 已生成执行计划（共 ${msg.stepsCount || 0} 步，${msg.pendingCount || 0} 步需确认），请在右侧「任务」面板点击确认或取消，Agent 正在等待您的确认。`,
          });
          break;
        case "task_step":
          if (msg.stepId) {
            taskStore.updateStep(msg.stepId, msg.status || "running", msg.detail, msg.result as string);
            timelineStore.updateStep(msg.stepId, {
              status: msg.status || "running",
              finalSummary: typeof msg.result === "string" ? msg.result : undefined,
              expanded: msg.status === "running",
            });

            if (msg.status === "running") {
              // 步骤首次开始(running 且无重试噪声)才向对话区注入步骤头；
              // 重试触发的 running 事件(detail 为「第 N 次重试…」)只刷新右栏，避免步骤头与错误被重复刷屏。
              if (!isRetryNoise(msg.detail || "")) {
                const step = taskStore.steps.find((s) => s.id === msg.stepId);
                const stepTitle = step?.title || `步骤 ${(msg.stepIndex || 0) + 1}`;
                timelineStore.revealStep(msg.stepId, true);
                chatStore.appendContent(assistantId, `\n${"\u2063STEP\u2063"}:id:${msg.stepId}:title:${stepTitle.replace(/\u2063/g, "")}${"\u2063"}\n`);
                // 重试过程的多行错误文案属于噪声，仅写入右栏步骤详情，不刷到对话区
                if (msg.detail && !isRetryNoise(msg.detail)) {
                  timelineStore.appendStepText(msg.stepId, `${msg.detail}\n\n`);
                  chatStore.appendContent(assistantId, `${msg.detail}\n\n`);
                }
              } else {
                // 重试中：仅让右栏感知该步骤处于重试态(步骤 detail 已由 updateStep 写入)
                timelineStore.revealStep(msg.stepId, true);
              }
            } else if (msg.status === "completed") {
              timelineStore.revealStep(msg.stepId, false);
              if (msg.detail) {
                timelineStore.appendStepText(msg.stepId, `${msg.detail}\n\n`);
                chatStore.appendContent(assistantId, `${msg.detail}\n\n`);
              }
            } else if (msg.status === "failed") {
              const step = taskStore.steps.find((s) => s.id === msg.stepId);
              const stepTitle = step?.title || `步骤 ${(msg.stepIndex || 0) + 1}`;
              // 取首行作为失败原因（剥离「步骤失败: 」前缀），人话化后只给对话区一条简洁提示，
              // 不再把「已尝试 N 次同方式重试 + M 次替代方式」等多行错误重复刷给用户；
              // 完整的失败原因会由随后的 task_pause 事件在对话区一次性清晰告知。
              const rawDetail = msg.detail || "未知错误";
              const reasonLine = rawDetail.split("\n")[0].replace(/^步骤失败:\s*/, "");
              timelineStore.revealStep(msg.stepId, true);
              timelineStore.appendStepText(msg.stepId, `${rawDetail}\n\n`);
              chatStore.appendContent(assistantId, `⚠️ 步骤「${stepTitle}」执行失败：${friendlyErrorMessage(reasonLine)}\n\n`);
            }
          }
          break;
        case "task_pause":
          taskStore.setPause(msg.reason || "step_failed", msg.message || "");
          // 暂停原因直接在对话区呈现，避免用户只从右侧面板黄色横幅感知异常
          {
            const pauseReason = msg.message || "任务执行已暂停";
            chatStore.addMessage({
              role: "system",
              content: `⚠️ 任务暂停：${friendlyErrorMessage(pauseReason)}`,
            });
          }
          // 暂停时停止 streaming，让 UI 恢复可交互
          chatStore.updateMessage(assistantId, { streaming: false });
          timelineStore.setMessageStreaming(assistantId, false);
          chatStore.setStreaming(false);
          isRunning.value = false;
          stopElapsedTimer();
          currentWS?.close();
          currentWS = null;
          break;
        case "task_done":
          // G4 结构化总结：仅当为结构化 TaskSummary 对象时存入 store（字符串兼容旧端，仅聊天区 SUMMARY 文本生效）
          if (msg.summary && typeof msg.summary !== "string") {
            taskStore.setSummary(msg.summary);
          }
          taskStore.setDone();
          chatStore.updateMessage(assistantId, { streaming: false });
          timelineStore.setMessageStreaming(assistantId, false);
          chatStore.setStreaming(false);
          isRunning.value = false;
          stopElapsedTimer();
          activeToolName.value = "";
          activeToolStatus.value = "";
          chatStore.setPendingConfirmation(null);
          if (msg.status === "cancelled") {
            taskStore.clear();
            // 计划被取消时不关闭 WS，允许用户继续对话
          } else {
            currentWS?.close();
            currentWS = null;
          }
          projectStore.loadFileTree();
          break;
        case "task_simple":
          // P2-1 简单任务信号：无 Plan，标记已完成态，让 TaskPanel 展示「简单任务·已完成」卡片
          taskStore.setSimpleTaskDone(true);
          chatStore.updateMessage(assistantId, { streaming: false });
          timelineStore.setMessageStreaming(assistantId, false);
          chatStore.setStreaming(false);
          isRunning.value = false;
          stopElapsedTimer();
          activeToolName.value = "";
          activeToolStatus.value = "";
          currentWS?.close();
          currentWS = null;
          break;
        case "file_changed":
          projectStore.loadFileTree();
          if (msg.filePath) {
            projectStore.loadFileContent(msg.filePath);
          }
          break;
        case "trust_list":
          // 信任管理面板数据回传（§4.8.2）
          sharedTrustGrants.value = Array.isArray(msg.grants) ? msg.grants : [];
          break;
        case "done":
          chatStore.updateMessage(assistantId, { streaming: false });
          timelineStore.setMessageStreaming(assistantId, false);
          chatStore.setStreaming(false);
          isRunning.value = false;
          stopElapsedTimer();
          activeToolName.value = "";
          activeToolStatus.value = "";
          chatStore.setPendingConfirmation(null);
          projectStore.loadFileTree();
          currentWS?.close();
          currentWS = null;
          break;
        case "close":
          // WebSocket 意外关闭时的兜底清理
          sharedReconnecting.value = false;
          sharedReconnectAttempt.value = 0;
          if (isRunning.value) {
            chatStore.updateMessage(assistantId, { streaming: false });
          timelineStore.setMessageStreaming(assistantId, false);
            chatStore.setStreaming(false);
            isRunning.value = false;
            stopElapsedTimer();
            activeToolName.value = "";
            activeToolStatus.value = "";
            chatStore.setPendingConfirmation(null);
            currentWS = null;
          }
          break;
        default:
          break;
      }
    });

    try {
      // 等待 WebSocket 连接就绪后再发送 HTTP 请求，确保 task_plan 等事件不丢失
      await currentWS.whenReady();

      const res = await fetch("/api/chat/send", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sessionId,
          message: messageContent,
          config: {
            providerId: provider.id,
            apiKey: provider.apiKey,
            model: provider.model,
            baseURL: provider.baseURL,
            maxTurns: settingsStore.settings.maxTurns,
            toolTimeout: settingsStore.settings.toolTimeout,
            projectPath: projectStore.rootPath || "",
            execution: settingsStore.settings.execution,
          },
        }),
      });

      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error || "请求失败");
      }
    } catch (err) {
      chatStore.updateMessage(assistantId, {
        content: `请求失败: ${err instanceof Error ? err.message : String(err)}`,
        streaming: false,
      });
      chatStore.setStreaming(false);
      isRunning.value = false;
      stopElapsedTimer();
      currentWS?.close();
      currentWS = null;
    }
  }

  /** 取消指定（或当前）会话的任务：通知后端并关闭 WS，重置运行态 */
  async function cancelSession(sessionId?: string) {
    const targetSessionId = sessionId || sessionStore.activeSessionId || undefined;
    if (targetSessionId) {
      try {
        await fetch("/api/chat/cancel", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ sessionId: targetSessionId }),
        });
      } catch { /* ignore */ }
    }
    if (currentWS) {
      currentWS.sendCancel();
      currentWS.close();
      currentWS = null;
    }
    error.value = null;
    isRunning.value = false;
    stopElapsedTimer();
    activeToolName.value = "";
    activeToolStatus.value = "";
    chatStore.setStreaming(false);
    chatStore.setPendingConfirmation(null);
  }

  /** 取消当前正在进行的请求（等价于 cancelSession 无参调用） */
  function cancelRequest() {
    void cancelSession();
  }

  /** 回应用户对危险工具的确认：发送结果并同步更新工具调用状态 */
  function confirmResponse(confirmId: string, approved: boolean) {
    currentWS?.sendRaw({ type: "confirm_result", confirmId, approved });
    const info = chatStore.pendingConfirmation;
    if (info?.toolName) {
      const matchingTool = chatStore.activeToolCalls.find(
        (t) => t.name === info.toolName && t.status === "awaiting_approval"
      );
      if (matchingTool) {
        if (approved) {
          chatStore.updateActiveToolCall(matchingTool.id, { status: "running" });
        } else {
          chatStore.updateActiveToolCall(matchingTool.id, { status: "error" });
        }
      }
    }
    activeToolStatus.value = approved ? "running" : "";
    chatStore.setPendingConfirmation(null);
  }

  /** 回应用户对整个计划的确认：发送结果，拒绝时清空任务 */
  function planConfirmResponse(approved: boolean) {
    currentWS?.sendRaw({ type: "plan_confirm_result", approved });
    taskStore.setPlanConfirming(false);
    if (!approved) {
      taskStore.clear();
    }
  }

  /**
   * 回应用户对一次中断的响应（HITL，§4.6）：通过 WS 发送 `interrupt_result` 回传后端，
   * 由 core `resolveInterrupt` 解锁 pending promise，并把响应转写为消息回流 LLM 重新推理。
   * 发送后清除本地 pending 中断态。
   */
  function submitInterrupt(resp: InterruptResponse) {
    if (!taskStore.pendingInterrupt) return;
    const id = taskStore.pendingInterrupt.interruptId;
    currentWS?.sendRaw({ type: "interrupt_result", interruptId: id, result: resp });
    taskStore.clearInterrupt();
    activeToolStatus.value = "";
  }

  /** 拉取本会话「记住的授权」列表（§4.8.2 信任管理面板） */
  function fetchTrustGrants() {
    currentWS?.sendRaw({ type: "trust_list" });
  }

  /** 收回一条「记住的授权」（§4.8.2 信任管理面板），回传后由后端推送最新列表 */
  function revokeTrustGrant(toolName: string, riskClass: string) {
    currentWS?.sendRaw({ type: "trust_revoke", toolName, riskClass });
  }

  /** 清除当前全局错误提示 */
  function clearError() {
    error.value = null;
  }

  /**
   * 重新生成（V3 消息操作菜单）：以最近一次用户消息内容重新发起 Agent 请求。
   * 若当前正在运行或无历史用户消息则忽略。
   */
  async function regenerate() {
    if (isRunning.value) return;
    const last = sharedLastUserMessage.value;
    if (!last) {
      error.value = "没有可重新生成的对话";
      return;
    }
    await sendMessage(last);
  }

  /** 清理 WebSocket 与运行态（切换会话前调用，避免事件串台） */
  function cleanupWS() {
    if (currentWS) {
      currentWS.close();
      currentWS = null;
    }
    isRunning.value = false;
    sharedReconnecting.value = false;
    stopElapsedTimer();
    activeToolName.value = "";
    activeToolStatus.value = "";
    chatStore.setStreaming(false);
    chatStore.setPendingConfirmation(null);
  }

  return {
    isReady: readonly(isReady),
    isRunning: readonly(isRunning),
    elapsed: readonly(elapsed),
    activeToolName: readonly(activeToolName),
    activeToolStatus: readonly(activeToolStatus),
    error: readonly(error),
    contextUsage: readonly(sharedContextUsage),
    reconnecting: readonly(sharedReconnecting),
    reconnectingAttempt: readonly(sharedReconnectAttempt),
    initialize,
    sendMessage,
    cancelRequest,
    confirmResponse,
    planConfirmResponse,
    submitInterrupt,
    fetchTrustGrants,
    revokeTrustGrant,
    trustGrants: readonly(sharedTrustGrants),
    clearError,
    regenerate,
    cleanupWS,
    cancelSession,
  };
}

/**
 * 判断一段文本是否为「自动重试噪声」。
 *
 * 后端 agent-loop 在 LLM 限流/临时错误时会自动重试，并通过以下渠道把重试过程
 * 透传给前端：
 *  - `text` 事件：`\n[重试 N/M，等待 Xs...]`
 *  - `task_step`(running) 的 detail：`第 N 次重试: <error>`
 *  - `task_step`(failed) 的 detail：`...已尝试 N 次同方式重试 + M 次替代方式。`
 *
 * 这些文本是过程噪声，不应重复刷到对话区；用户只需在最后看到一次「失败原因」
 * （由 task_pause 事件给出）。右栏任务面板仍保留步骤级重试详情，不丢失信息。
 *
 * @param text 待判断的文本
 * @returns 是否为重试噪声
 */
function isRetryNoise(text: string): boolean {
  if (!text) return false;
  return (
    /\[重试\s*\d+\/\d+，等待\s*\d+s\.\.\.\]/.test(text) ||
    /第\s*\d+\s*次重试/.test(text) ||
    /已尝试\s*\d+\s*次同方式重试/.test(text)
  );
}

/**
 * 将后端/模型的原始错误字符串转换为对用户友好的中文提示。
 *
 * 针对常见错误（401/403/404/429/超时/网络不可达等）返回对应的排查建议，
 * 无法归类时回退为 `模型调用失败: <原始信息>`。
 *
 * @param raw 原始错误消息
 * @returns 人话化的错误提示
 */
function friendlyErrorMessage(raw: string): string {
  const lower = raw.toLowerCase();
  if (lower.includes("401") || lower.includes("unauthorized") || lower.includes("invalid api key") || lower.includes("incorrect api key")) {
    return "API Key 无效，请在右上角设置中配置正确的模型 API Key";
  }
  if (lower.includes("403") || lower.includes("forbidden")) {
    return "API 访问被拒绝，请检查 API Key 权限或模型可用性";
  }
  if (lower.includes("404") || lower.includes("not found") || lower.includes("model not found")) {
    return "模型不存在，请在设置中更换模型名称或检查 baseURL 是否正确";
  }
  if (lower.includes("429") || lower.includes("rate") || lower.includes("too many requests")) {
    return "请求过于频繁，请稍后重试或切换模型";
  }
  if (lower.includes("econnrefused") || lower.includes("connection refused") || lower.includes("cannot connect")) {
    return "无法连接模型服务，请检查 baseURL 地址是否正确，或网络是否可达";
  }
  if (lower.includes("timeout") || lower.includes("etimedout")) {
    return "模型响应超时，请检查网络连接或切换模型重试";
  }
  if (lower.includes("fetch failed") || lower.includes("network")) {
    return "网络连接失败，请检查 baseURL 是否正确，或模型服务是否可用";
  }
  return `模型调用失败: ${raw}`;
}
