import { defineStore } from "pinia";
import { ref, computed } from "vue";

export interface ChatMessage {
  id: string;
  role: "user" | "assistant" | "system" | "tool";
  content: string;
  toolCalls?: { id: string; type: string; function: { name: string; arguments: string } }[];
  toolResults?: { name: string; result: { success: boolean; output: string; error?: string } }[];
  timestamp: number;
  streaming?: boolean;
}

export const useChatStore = defineStore("chat", () => {
  const messages = ref<ChatMessage[]>([]);
  const isStreaming = ref(false);
  const currentStreamContent = ref("");
  const activeToolCalls = ref<Map<string, { name: string; params?: Record<string, unknown>; status: "running" | "success" | "error" }>>(new Map());

  const lastMessage = computed(() => messages.value[messages.value.length - 1]);

  function addMessage(msg: Omit<ChatMessage, "id" | "timestamp">) {
    const id = crypto.randomUUID();
    messages.value.push({ ...msg, id, timestamp: Date.now() });
    return id;
  }

  function updateMessage(id: string, updates: Partial<ChatMessage>) {
    const idx = messages.value.findIndex((m) => m.id === id);
    if (idx !== -1) {
      messages.value[idx] = { ...messages.value[idx], ...updates };
    }
  }

  function appendToLastAssistant(content: string) {
    const last = messages.value[messages.value.length - 1];
    if (last && last.role === "assistant" && last.streaming) {
      last.content += content;
    }
  }

  function addToolCall(toolName: string, params?: Record<string, unknown>) {
    const id = crypto.randomUUID();
    activeToolCalls.value.set(id, { name: toolName, params, status: "running" });
    return id;
  }

  function updateToolCall(id: string, status: "running" | "success" | "error") {
    const tc = activeToolCalls.value.get(id);
    if (tc) {
      tc.status = status;
    }
  }

  function updateToolCallByName(toolName: string, status: "running" | "success" | "error") {
    for (const tc of activeToolCalls.value.values()) {
      if (tc.name === toolName && tc.status === "running") {
        tc.status = status;
        return;
      }
    }
  }

  function clearMessages() {
    messages.value = [];
    activeToolCalls.value.clear();
  }

  function setStreaming(val: boolean) {
    isStreaming.value = val;
  }

  function setCurrentStreamContent(content: string) {
    currentStreamContent.value = content;
  }

  return {
    messages,
    isStreaming,
    currentStreamContent,
    activeToolCalls,
    lastMessage,
    addMessage,
    updateMessage,
    appendToLastAssistant,
    addToolCall,
    updateToolCall,
    updateToolCallByName,
    clearMessages,
    setStreaming,
    setCurrentStreamContent,
  };
});
