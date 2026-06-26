import { ref, readonly } from "vue";
import { useChatStore } from "../stores/chat";
import { useSettingsStore } from "../stores/settings";
import type { LLMProvider, AgentEvent } from "@ai-tool/core";

let coreModule: typeof import("@ai-tool/core") | null = null;

async function loadCoreModules() {
  if (!coreModule) {
    coreModule = await import("@ai-tool/core");
  }
  return coreModule;
}

export function useAgent() {
  const isReady = ref(false);
  const isRunning = ref(false);
  const error = ref<string | null>(null);
  const chatStore = useChatStore();
  const settingsStore = useSettingsStore();

  let agentLoop: import("@ai-tool/core").AgentLoop | null = null;

  async function initialize() {
    try {
      await loadCoreModules();
      isReady.value = true;
    } catch (e) {
      error.value = `初始化失败: ${e instanceof Error ? e.message : String(e)}`;
    }
  }

  function buildAgent(): import("@ai-tool/core").AgentLoop {
    const core = coreModule!;
    const provider = settingsStore.activeProvider;
    if (!provider) throw new Error("未选择模型");

    const llmProvider: LLMProvider = core.createProvider(
      provider.id as import("@ai-tool/core").LLMProviderName,
      provider.apiKey || "ollama",
      provider.model,
      provider.baseURL
    );

    const toolRegistry = new core.ToolRegistry();
    toolRegistry.registerAll(core.createFileTools());
    toolRegistry.register(core.bashTool);
    toolRegistry.registerAll(core.createSearchTools());
    toolRegistry.registerAll(core.createGitTools());
    toolRegistry.registerAll(core.createWebTools());

    return new core.AgentLoop({
      provider: llmProvider,
      toolRegistry,
      model: provider.model,
      maxTurns: settingsStore.settings.maxTurns,
      toolTimeout: settingsStore.settings.toolTimeout,
      requestApproval: async (message: string) => {
        return window.confirm(`[需要确认] ${message}\n是否批准?`);
      },
    });
  }

  async function sendMessage(content: string) {
    if (!isReady.value || isRunning.value) return;
    if (!coreModule) {
      error.value = "核心模块未加载";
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

    try {
      agentLoop = buildAgent();
      let fullContent = "";

      for await (const event of agentLoop.run(content)) {
        if (!isRunning.value) break; // user cancelled

        switch (event.type) {
          case "text":
            fullContent += event.content;
            chatStore.updateMessage(assistantId, { content: fullContent });
            break;
          case "tool_start":
            chatStore.addMessage({
              role: "tool",
              content: `工具调用: ${event.toolName}`,
              toolResults: [
                {
                  name: event.toolName,
                  result: { success: true, output: "执行中..." },
                },
              ],
            });
            break;
          case "tool_end":
            chatStore.addMessage({
              role: "tool",
              content: `工具完成: ${event.toolName}`,
              toolResults: [
                { name: event.toolName, result: event.result },
              ],
            });
            break;
          case "error":
            error.value = event.message;
            chatStore.addMessage({
              role: "system",
              content: `错误: ${event.message}`,
            });
            break;
          case "done":
            break;
        }
      }

      chatStore.updateMessage(assistantId, { streaming: false });
    } catch (e) {
      error.value = e instanceof Error ? e.message : String(e);
      chatStore.updateMessage(assistantId, {
        content: `请求失败: ${error.value}`,
        streaming: false,
      });
    } finally {
      chatStore.setStreaming(false);
      isRunning.value = false;
      agentLoop = null;
    }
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
