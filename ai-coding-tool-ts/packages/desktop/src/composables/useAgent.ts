/**
 * useAgent - Agent 通信桥接
 *
 * 浏览器模式: 模拟 Agent UI 交互（不依赖 @ai-tool/core）
 * Tauri 模式: 通过 IPC 调用 Rust 侧运行的 Agent Core
 *
 * @ai-tool/core 包含 Node.js 原生模块（better-sqlite3/fs/child_process），
 * 无法在浏览器中运行。Web 预览仅展示 UI 效果。
 */
import { ref, readonly } from "vue";
import { useChatStore } from "../stores/chat";
import { useSettingsStore } from "../stores/settings";

export function useAgent() {
  const isReady = ref(true);
  const isRunning = ref(false);
  const error = ref<string | null>(null);
  const chatStore = useChatStore();
  const settingsStore = useSettingsStore();

  function initialize() {
    isReady.value = true;
  }

  async function sendMessage(content: string) {
    if (isRunning.value) return;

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

    const demoResponse = [
      "你好！我看到了你的消息。",
      "",
      "> AI 编程助手正在通过 Tauri 桌面应用运行。Web 预览版仅用于展示 UI 交互效果。",
      "",
      "### 可用功能",
      "- 多模型切换（DeepSeek / 通义千问 / Ollama）",
      "- 会话管理（创建/切换/删除）",
      "- 文件树浏览",
      "- 设置面板（API Key / 模型配置）",
      "",
      "要体验完整的 Agent 能力，请通过以下方式运行：",
      "",
      "```bash",
      "# CLI 终端模式",
      "cd ai-coding-tool-ts && ./start.sh -p deepseek",
      "",
      "# 或桌面模式（需安装 Rust）",
      "cd packages/desktop && cargo tauri dev",
      "```",
    ];

    for (const line of demoResponse) {
      await new Promise((r) => setTimeout(r, 80 + Math.random() * 40));
      chatStore.updateMessage(assistantId, {
        content: (chatStore.messages.find((m) => m.id === assistantId)?.content || "") + line + "\n",
      });
    }

    chatStore.updateMessage(assistantId, { streaming: false });
    chatStore.setStreaming(false);
    isRunning.value = false;
  }

  function cancelRequest() {
    isRunning.value = false;
    chatStore.setStreaming(false);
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
    clearError,
  };
}
