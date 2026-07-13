/**
 * useAgent - 桌面版 Agent 通信桥接
 *
 * 通过 HTTP POST /api/chat/send 发起 Agent 请求，
 * 通过 WebSocket /ws/chat 接收实时事件流。
 * 后端由 packages/server 的 Express 服务提供（端口 3001）。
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
  let activeToolCallId: string | null = null;

  // 将用户的工具审批结果回传给后端；只有存在待确认项时才发送，避免误放行。
  function confirmResponse(approved: boolean) {
    const confirm = chatStore.pendingConfirmation;
    if (currentWS && confirm) {
      currentWS.send(JSON.stringify({ type: "tool_approval_response", approved, confirmId: confirm.confirmId }));
    }
    chatStore.setPendingConfirmation(null);
  }

  async function sendMessage(content: string) {
    if (isRunning.value) return;

    const provider = settingsStore.activeProvider;
    if (!provider) {
      error.value = "请先在设置中配置模型";
      return;
    }

    const sessionId = crypto.randomUUID();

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
        case "tool_approval_request":
          chatStore.setPendingConfirmation({
            confirmId: msg.confirmId || crypto.randomUUID(),
            message: msg.message || "Allow this tool to run?",
            toolName: msg.toolName,
            riskLevel: msg.riskLevel || "safe",
          });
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
          if (msg.filePath) {
            projectStore.loadFileContent(msg.filePath);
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

  function cancelRequest() {
    if (currentWS) {
      currentWS.sendCancel();
      currentWS.close();
      currentWS = null;
    }
    error.value = null;
    isRunning.value = false;
    chatStore.setStreaming(false);
  }

  function clearError() {
    error.value = null;
  }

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
