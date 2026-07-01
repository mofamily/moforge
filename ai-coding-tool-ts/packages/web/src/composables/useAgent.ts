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
import { createChatWS } from "../api/chat";
import type { WSMessage } from "../types";

export function useAgent() {
  const isReady = ref(true);
  const isRunning = ref(false);
  const error = ref<string | null>(null);
  const chatStore = useChatStore();
  const settingsStore = useSettingsStore();
  const sessionStore = useSessionStore();
  const projectStore = useProjectStore();
  const taskStore = useTaskStore();

  let currentWS: ReturnType<typeof createChatWS> | null = null;

  function initialize() {
    isReady.value = true;
  }

  async function ensureSessionId(): Promise<string> {
    let sessionId = sessionStore.activeSessionId;
    if (!sessionId) {
      const provider = settingsStore.activeProvider;
      const session = await sessionStore.createSession(
        `会话 ${(sessionStore.sessions.length || 0) + 1}`,
        projectStore.rootPath || "",
        provider?.model || "unknown",
      );
      sessionId = session.id;
      projectStore.setSessionId(sessionId);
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

    const sessionId = await ensureSessionId();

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
            const needsApproval = msg.requiresApproval || false;
            chatStore.addActiveToolCall({
              id: tcId,
              name: msg.toolName || "未知工具",
              params: msg.params,
              riskLevel: msg.riskLevel || "safe",
              requiresApproval: needsApproval,
              status: needsApproval ? "awaiting_approval" : "running",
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
          {
            chatStore.setPendingConfirmation({
              confirmId: msg.confirmId || "",
              message: msg.message || "",
              toolName: msg.toolName,
              riskLevel: msg.riskLevel,
            });
            // 兜底：确保对应工具状态同步为 awaiting_approval
            if (msg.toolName) {
              const matchingTool = chatStore.activeToolCalls.find(
                (t) => t.name === msg.toolName
              );
              if (matchingTool) {
                chatStore.updateActiveToolCall(matchingTool.id, {
                  status: "awaiting_approval",
                });
              }
            }
          }
          break;
        case "error":
          error.value = msg.message || "未知错误";
          chatStore.addMessage({
            role: "system",
            content: `错误: ${msg.message}`,
          });
          break;
        case "task_plan":
          if (msg.steps) {
            taskStore.setSteps(msg.steps.map((s) => ({
              id: s.id,
              title: s.title,
              status: s.status as any,
            })));
          }
          break;
        case "task_step":
          if (msg.stepId) {
            taskStore.updateStep(msg.stepId, msg.status || "running", msg.detail, msg.result as string);
          }
          break;
        case "task_done":
          taskStore.markAllCompleted();
          break;
        case "file_changed":
          projectStore.loadFileTree();
          if (msg.filePath) {
            projectStore.loadFileContent(msg.filePath);
          }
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
            projectPath: projectStore.rootPath || "",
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
