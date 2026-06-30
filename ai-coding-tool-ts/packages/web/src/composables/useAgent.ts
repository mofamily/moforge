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
import { createChatWS } from "../api/chat";
import type { WSMessage } from "../types";

export function useAgent() {
  const isReady = ref(true);
  const isRunning = ref(false);
  const error = ref<string | null>(null);
  const chatStore = useChatStore();
  const settingsStore = useSettingsStore();
  const sessionStore = useSessionStore();

  let currentWS: ReturnType<typeof createChatWS> | null = null;

  function initialize() {
    isReady.value = true;
  }

  function ensureSessionId(): string {
    let sessionId = sessionStore.activeSessionId;
    if (!sessionId) {
      const provider = settingsStore.activeProvider;
      const session = {
        id: crypto.randomUUID(),
        name: `会话 ${(sessionStore.sessions.length || 0) + 1}`,
        model: provider?.model || "unknown",
        projectPath: "",
        messageCount: 0,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      sessionStore.sessions.unshift(session);
      sessionStore.activeSessionId = session.id;
      sessionId = session.id;
    }
    return sessionId;
  }

  async function sendMessage(content: string) {
    if (isRunning.value) return;

    const provider = settingsStore.activeProvider;
    if (!provider) {
      error.value = "请先在设置中配置模型";
      return;
    }

    const sessionId = ensureSessionId();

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
          chatStore.appendContent(assistantId, msg.content || "");
          break;
        case "tool_start":
          {
            const tcId = msg.toolCallId || crypto.randomUUID();
            chatStore.addActiveToolCall({
              id: tcId,
              name: msg.toolName || "未知工具",
              params: msg.params,
              riskLevel: msg.riskLevel || "safe",
              requiresApproval: msg.requiresApproval || false,
              status: "running",
            });
          }
          break;
        case "tool_end":
          if (msg.toolCallId) {
            const result = msg.result as any;
            chatStore.updateActiveToolCall(msg.toolCallId, {
              status: result?.success === false ? "error" : "success",
              result: msg.result,
            });
            setTimeout(() => chatStore.removeActiveToolCall(msg.toolCallId!), 3000);
          }
          chatStore.addToolResult(assistantId, msg.toolName || "", {
            success: true,
            output: JSON.stringify(msg.result),
          });
          break;
        case "confirm_required":
          chatStore.setPendingConfirmation({
            confirmId: msg.confirmId || "",
            message: msg.message || "",
            toolName: msg.toolName,
            riskLevel: msg.riskLevel,
          });
          break;
        case "error":
          error.value = msg.message || "未知错误";
          chatStore.addMessage({
            role: "system",
            content: `错误: ${msg.message}`,
          });
          break;
        case "done":
          chatStore.updateMessage(assistantId, { streaming: false });
          chatStore.setStreaming(false);
          isRunning.value = false;
          currentWS?.close();
          currentWS = null;
          break;
        default:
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
      chatStore.updateMessage(assistantId, {
        content: `请求失败: ${err instanceof Error ? err.message : String(err)}`,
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

  function confirmResponse(confirmId: string, approved: boolean) {
    if (currentWS?.ws && currentWS.ws.readyState === WebSocket.OPEN) {
      currentWS.ws.send(JSON.stringify({ type: "confirm_result", confirmId, approved }));
    }
    chatStore.setPendingConfirmation(null);
  }

  function clearError() {
    error.value = null;
  }

  return {
    isReady: readonly(isReady),
    isRunning: readonly(isRunning),
    error: readonly(error),
    initialize,
    sendMessage,
    cancelRequest,
    confirmResponse,
    clearError,
  };
}
