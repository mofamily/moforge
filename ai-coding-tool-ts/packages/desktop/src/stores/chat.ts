import { defineStore } from "pinia";
import { ref, computed } from "vue";
import type { Message, ToolCall, ToolResult } from "@ai-tool/core";
import type { PendingConfirmation } from "../types";

export interface ChatMessage {
  id: string;
  role: "user" | "assistant" | "system" | "tool";
  content: string;
  toolCalls?: ToolCall[];
  toolResults?: { name: string; result: ToolResult }[];
  timestamp: number;
  streaming?: boolean;
}

export const useChatStore = defineStore("chat", () => {
  const messages = ref<ChatMessage[]>([]);
  const isStreaming = ref(false);
  const currentStreamContent = ref("");
  const activeToolCalls = ref<Map<string, { name: string; status: "running" | "success" | "error" }>>(new Map());
  const pendingConfirmation = ref<PendingConfirmation | null>(null);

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

  function addToolCall(toolName: string) {
    const id = crypto.randomUUID();
    activeToolCalls.value.set(id, { name: toolName, status: "running" });
    return id;
  }

  function updateToolCall(id: string, status: "running" | "success" | "error") {
    const tc = activeToolCalls.value.get(id);
    if (tc) {
      tc.status = status;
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

  function setPendingConfirmation(confirm: PendingConfirmation | null) {
    pendingConfirmation.value = confirm;
  }

  return {
    messages,
    isStreaming,
    currentStreamContent,
    activeToolCalls,
    pendingConfirmation,
    lastMessage,
    addMessage,
    updateMessage,
    appendToLastAssistant,
    addToolCall,
    updateToolCall,
    clearMessages,
    setStreaming,
    setCurrentStreamContent,
    setPendingConfirmation,
  };
});
