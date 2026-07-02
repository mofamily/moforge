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
import { createChatWS } from "../api/chat";
import type { WSMessage } from "../types";

export function useAgent() {
  const isReady = ref(true);
  const isRunning = ref(false);
  const error = ref<string | null>(null);
  const chatStore = useChatStore();
  const settingsStore = useSettingsStore();
  const taskStore = useTaskStore();

  let currentWS: ReturnType<typeof createChatWS> | null = null;
  let activeToolCallId: string | null = null;
  const pendingApproval = ref<string | null>(null);

  /** Tool approval dialog — resolves when user clicks approve/deny */
  async function requestToolApproval(message: string): Promise<boolean> {
    pendingApproval.value = message;
    return new Promise((resolve) => {
      const approve = () => {
        pendingApproval.value = null;
        if (currentWS) currentWS.send(JSON.stringify({ type: "tool_approval_response", approved: true }));
        resolve(true);
        cleanup();
      };
      const deny = () => {
        pendingApproval.value = null;
        if (currentWS) currentWS.send(JSON.stringify({ type: "tool_approval_response", approved: false }));
        resolve(false);
        cleanup();
      };
      const cleanup = () => {
        window.removeEventListener("keydown", escHandler);
      };
      const escHandler = (e: KeyboardEvent) => {
        if (e.key === "Escape") deny();
      };
      window.addEventListener("keydown", escHandler);
      // @ts-expect-error custom events for UI dialog
      window.__toolApprovalCallbacks = { approve, deny };
    });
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
          requestToolApproval(msg.message || "Allow this tool to run?");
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
      }
    });

    try {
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
    pendingApproval: readonly(pendingApproval),
    sendMessage,
    cancelRequest,
    clearError,
    initialize,
  };
}
