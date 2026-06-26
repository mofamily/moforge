/**
 * useAgent - 浏览器版 Agent 通信桥接
 *
 * 通过 WebSocket 连接后端服务器，实现实时流式通信。
 *
 * 协议：
 *   发送: { type: "chat", id: "uuid", content: "消息", config: {...} }
 *   接收: { type: "text" | "tool_start" | "tool_end" | "error" | "done", ... }
 */

import { ref, readonly } from "vue";
import { useChatStore } from "../stores/chat";
import { useSettingsStore, type ProviderConfig } from "../stores/settings";

export function useAgent() {
  const isReady = ref(false);
  const isRunning = ref(false);
  const error = ref<string | null>(null);
  const chatStore = useChatStore();
  const settingsStore = useSettingsStore();

  let ws: WebSocket | null = null;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;

  function connect() {
    const protocol = location.protocol === "https:" ? "wss:" : "ws:";
    const wsUrl = `${protocol}//${location.host}/ws`;

    if (ws && ws.readyState === WebSocket.OPEN) return;
    if (ws && ws.readyState === WebSocket.CONNECTING) return;

    ws = new WebSocket(wsUrl);

    ws.onopen = () => {
      isReady.value = true;
      error.value = null;
    };

    ws.onclose = () => {
      isReady.value = false;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      reconnectTimer = setTimeout(connect, 3000);
    };

    ws.onerror = () => {
      ws?.close();
    };

    ws.onmessage = (event) => {
      try {
        const msg = JSON.parse(event.data);
        handleServerMessage(msg);
      } catch {
        // ignore parse errors
      }
    };
  }

  function handleServerMessage(msg: Record<string, unknown>) {
    switch (msg.type) {
      case "text":
        chatStore.appendToLastAssistant(msg.content as string);
        break;

      case "tool_start":
        chatStore.addToolCall(msg.toolName as string, msg.params as Record<string, unknown>);
        break;

      case "tool_end": {
        const toolName = msg.toolName as string;
        chatStore.updateToolCallByName(toolName, "success");
        break;
      }

      case "error":
        error.value = msg.message as string;
        chatStore.appendToLastAssistant(`\n\n> **错误:** ${msg.message}\n`);
        break;

      case "done":
        isRunning.value = false;
        chatStore.setStreaming(false);
        break;
    }
  }

  async function sendMessage(content: string) {
    if (isRunning.value || !ws || ws.readyState !== WebSocket.OPEN) {
      if (!isReady.value) {
        error.value = "后端服务未连接，请确保服务器已启动";
      }
      return;
    }

    const provider = settingsStore.activeProvider;
    if (!provider) {
      error.value = "未选择模型，请在设置中配置";
      return;
    }

    chatStore.addMessage({ role: "user", content });
    chatStore.setStreaming(true);
    isRunning.value = true;
    error.value = null;

    const assistantId = chatStore.addMessage({
      role: "assistant",
      content: "",
      streaming: true,
    });

    const wsMessage = {
      type: "chat",
      id: assistantId,
      content,
      config: {
        provider: provider.id,
        apiKey: provider.apiKey,
        baseURL: provider.baseURL,
        model: provider.model,
        maxTurns: settingsStore.settings.maxTurns,
        toolTimeout: settingsStore.settings.toolTimeout * 1000,
      },
    };

    ws.send(JSON.stringify(wsMessage));
  }

  function cancelRequest() {
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: "cancel" }));
    }
    isRunning.value = false;
    chatStore.setStreaming(false);
  }

  function clearError() {
    error.value = null;
  }

  function disconnect() {
    if (reconnectTimer) clearTimeout(reconnectTimer);
    ws?.close();
    ws = null;
    isReady.value = false;
  }

  connect();

  return {
    isReady: readonly(isReady),
    isRunning: readonly(isRunning),
    error: readonly(error),
    connect,
    sendMessage,
    cancelRequest,
    clearError,
    disconnect,
  };
}
