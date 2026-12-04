/**
 * useAgent - 桌面版 Agent 通信桥接
 *
 * 通过 HTTP POST /api/chat/send 发起 Agent 请求，
 * 通过 WebSocket /ws/chat 接收实时事件流。
 * 后端由 packages/web/server 的 Express 服务提供（端口 3001）。
 * Vite 开发模式下通过 proxy 转发，Tauri 生产模式下通过 localhost 直连。
 */
import { ref, readonly } from "vue";
import { useChatStore } from "../stores/chat";
import { useSettingsStore } from "../stores/settings";
import { useTaskStore } from "../stores/task";
import { useProjectStore } from "../stores/project";
import { createChatWS } from "../api/chat";
import type { WSMessage } from "../types";

/**
 * useAgent — 桌面端 Agent 通信桥接组合式函数。
 *
 * 职责：封装「HTTP 发起请求 + WebSocket 接收事件流」的双向通信，
 * 把后端推送的事件（文本、工具调用、任务计划、文件变更等）映射到各 Pinia store，
 * 并向 UI 暴露 sendMessage / cancelRequest / confirmResponse 等只读状态与控制方法。
 *
 * @returns 包含 isReady / isRunning / error（均为 readonly）以及控制方法
 */
export function useAgent() {
  const isReady = ref(true);
  const isRunning = ref(false);
  const error = ref<string | null>(null);
  const chatStore = useChatStore();
  const settingsStore = useSettingsStore();
  const taskStore = useTaskStore();
  const projectStore = useProjectStore();

  let currentWS: ReturnType<typeof createChatWS> | null = null;
  // #274（三轮审查 P2）：记录本轮 sessionId，供取消时 POST 兜底（WS 未 OPEN 时 sendCancel 是 no-op）。
  let currentSessionId: string | null = null;
  let activeToolCallId: string | null = null;

  // 将用户对一次中断（HITL）的响应回传给后端；只有存在待确认项时才发送，避免误放行。
  // 后端 chat-ws 按 interrupt_result 解包：{ interruptId, result: InterruptResponse }
  function confirmResponse(approved: boolean) {
    const confirm = chatStore.pendingConfirmation;
    if (currentWS && confirm) {
      currentWS.send(JSON.stringify({
        type: "interrupt_result",
        interruptId: confirm.confirmId,
        result: { kind: "confirm", approved, remember: false },
      }));
    }
    chatStore.setPendingConfirmation(null);
  }

/**
 * 发送一条用户消息并触发 Agent 运行（desktop 版）。
 * @param content 消息内容
 */
  async function sendMessage(content: string) {
    if (isRunning.value) return;

    const provider = settingsStore.activeProvider;
    if (!provider) {
      error.value = "请先在设置中配置模型";
      return;
    }

    const sessionId = crypto.randomUUID();
    currentSessionId = sessionId;

    chatStore.addMessage({ role: "user", content });
    chatStore.setStreaming(true);
    isRunning.value = true;
    error.value = null;

    const assistantId = chatStore.addMessage({
      role: "assistant",
      content: "",
      streaming: true,
    });

    currentWS = createChatWS(sessionId);

    currentWS.onEvent((msg: WSMessage) => {
      switch (msg.type) {
        case "text":
          chatStore.appendToLastAssistant(msg.content || "");
          break;
        case "interrupt":
          // 统一 HITL 中断（§4.6）：工具授权/choice/input/batch 共用 interrupt 事件。
          // 用 pendingConfirmation 驱动 ConfirmDialog 渲染，回传时映射为 interrupt_result。
          if (msg.interruptId) {
            chatStore.setPendingConfirmation({
              confirmId: msg.interruptId,
              message: msg.title || msg.message || "需要你的确认",
              toolName: msg.toolName,
              riskLevel: msg.riskLevel,
              kind: msg.kind || "confirm",
              title: msg.title,
            });
          }
          break;
        case "interrupt_closed":
          // #57：超时/断线自动拒绝广播——关闭仍挂着的授权卡
          if (chatStore.pendingConfirmation?.confirmId === msg.interruptId) {
            chatStore.setPendingConfirmation(null);
          }
          break;
        case "tool_start":
          activeToolCallId = chatStore.addToolCall(msg.toolName || "");
          break;
        case "tool_end":
          if (activeToolCallId) {
            chatStore.updateToolCall(activeToolCallId, "success");
            activeToolCallId = null;
          }
          break;
        case "error":
          error.value = msg.message || "未知错误";
          chatStore.setStreaming(false);
          isRunning.value = false;
          currentWS?.close();
          currentWS = null;
          break;
        case "done":
          chatStore.updateMessage(assistantId, { streaming: false });
          chatStore.setStreaming(false);
          isRunning.value = false;
          currentWS?.close();
          currentWS = null;
          break;
        case "task_plan":
          if (msg.steps) {
            taskStore.setPlan(msg.planId || "", msg.steps.map((s: any) => ({
              id: s.id,
              title: s.title,
              description: s.description,
              status: "pending",
              safety: s.safety,
              complexity: s.complexity,
              dependencies: s.dependencies,
            })));
          }
          break;
        case "task_step":
          if (msg.stepId) {
            taskStore.updateStep(msg.stepId, msg.status || "running", msg.detail, msg.result as string);
          }
          break;
        case "task_pause":
          taskStore.setPause(msg.reason || "step_failed", msg.message || "");
          break;
        case "task_done":
          taskStore.setDone();
          break;
        case "file_changed":
          projectStore.loadFileTree();
          if (msg.path) {
            projectStore.loadFileContent(msg.path);
          }
          break;
      }
    });

    try {
      // 等待 WebSocket 连接就绪后再发 HTTP 请求，防止 task_plan 等早期事件丢失
      await currentWS.wsReady;

      const res = await fetch("/api/chat/send", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sessionId,
          message: content,
          config: {
            providerId: provider.id,
            apiKey: provider.apiKey,
            model: provider.model,
            baseURL: provider.baseURL,
            maxTurns: settingsStore.settings.maxTurns,
            toolTimeout: settingsStore.settings.toolTimeout,
          },
        }),
      });

      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error((body as any).error || "请求失败");
      }
    } catch (err) {
      error.value = err instanceof Error ? err.message : String(err);
      chatStore.updateMessage(assistantId, {
        content: `请求失败: ${error.value}`,
        streaming: false,
      });
      chatStore.setStreaming(false);
      isRunning.value = false;
      currentWS?.close();
      currentWS = null;
    }
  }

/**
 * 取消当前运行中的 Agent 请求。
 */
  function cancelRequest() {
    // #274（三轮审查 P2）：与 web 端 #246 同口径——WS.sendCancel 在 CONNECTING/CLOSING 时是
    // 静默 no-op，后端 cancelAgent 从未调用会令 HITL wait 永久挂起。补 POST 兜底（服务端幂等）。
    if (currentSessionId) {
      void fetch("/api/chat/cancel", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sessionId: currentSessionId }),
      }).catch((err) => console.warn("[desktop] 后端取消请求失败", err));
    }
    if (currentWS) {
      currentWS.sendCancel();
      currentWS.close();
      currentWS = null;
    }
    currentSessionId = null;
    error.value = null;
    isRunning.value = false;
    chatStore.setStreaming(false);
  }

/**
 * 清除当前错误状态。
 */
  function clearError() {
    error.value = null;
  }

/**
 * 初始化组合式：加载设置/会话并建立与后端的连接。
 */
  function initialize() {
    isReady.value = true;
  }

  return {
    isReady: readonly(isReady),
    isRunning: readonly(isRunning),
    error: readonly(error),
    sendMessage,
    cancelRequest,
    clearError,
    confirmResponse,
    initialize,
  };
}
