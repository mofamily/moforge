/**
 * Chat Store - 聊天消息状态管理（Web 版）
 *
 * 与 desktop 版的区别：
 * - 移除 @ai-tool/core 类型依赖
 * - 通过 API/WebSocket 与后端通信
 */
import { defineStore } from "pinia";
import { ref, computed } from "vue";
import type { ActiveToolCall, PendingConfirmation, ChatInputImage } from "../types";

export interface ChatMessage {
  id: string;
  role: "user" | "assistant" | "system" | "tool";
  content: string;
  images?: { dataUrl: string }[];
  toolCalls?: { id: string; function: { name: string; arguments: string } }[];
  toolResults?: {
    toolCallId?: string;
    name: string;
    result: { success: boolean; output?: string; error?: string };
    stepId?: string;
    stepTitle?: string;
    stepIndex?: number;
  }[];
  timestamp: number;
  streaming?: boolean;
}

export const useChatStore = defineStore("chat", () => {
  const messages = ref<ChatMessage[]>([]);
  const isStreaming = ref(false);
  const activeToolCalls = ref<ActiveToolCall[]>([]);
  const pendingConfirmation = ref<PendingConfirmation | null>(null);
  const selectedImages = ref<ChatInputImage[]>([]);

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

  function appendContent(id: string, content: string) {
    const msg = messages.value.find((m) => m.id === id);
    if (msg) {
      msg.content += content;
    }
  }

  function addToolResult(
    msgId: string,
    name: string,
    result: { success: boolean; output?: string; error?: string },
    stepInfo?: { stepId?: string; stepTitle?: string; stepIndex?: number; toolCallId?: string }
  ) {
    const msg = messages.value.find((m) => m.id === msgId);
    if (msg) {
      if (!msg.toolResults) msg.toolResults = [];
      msg.toolResults.push({ name, result, ...stepInfo });
    }
  }

  function clearMessages() {
    messages.value = [];
  }

  function setMessages(msgs: ChatMessage[]) {
    messages.value = msgs;
  }

  async function loadMessages(sessionId: string) {
    const { chatApi } = await import("../api/chat");
    try {
      const msgs = await chatApi.getMessages(sessionId);
      activeToolCalls.value = [];
      pendingConfirmation.value = null;
      isStreaming.value = false;
      messages.value = msgs;
    } catch {
      activeToolCalls.value = [];
      pendingConfirmation.value = null;
      isStreaming.value = false;
      messages.value = [];
    }
  }

  function setStreaming(val: boolean) {
    isStreaming.value = val;
  }

  function addActiveToolCall(tc: ActiveToolCall) {
    activeToolCalls.value.push(tc);
  }

  function updateActiveToolCall(id: string, updates: Partial<ActiveToolCall>) {
    const idx = activeToolCalls.value.findIndex((t) => t.id === id);
    if (idx !== -1) {
      activeToolCalls.value[idx] = { ...activeToolCalls.value[idx], ...updates };
    }
  }

  function removeActiveToolCall(id: string) {
    activeToolCalls.value = activeToolCalls.value.filter((t) => t.id !== id);
  }

  function setPendingConfirmation(confirm: PendingConfirmation | null) {
    pendingConfirmation.value = confirm;
  }

  function addImage(img: ChatInputImage) {
    selectedImages.value.push(img);
  }

  function removeImage(id: string) {
    selectedImages.value = selectedImages.value.filter((img) => img.id !== id);
  }

  function clearImages() {
    selectedImages.value = [];
  }

  return {
    messages,
    isStreaming,
    activeToolCalls,
    pendingConfirmation,
    selectedImages,
    lastMessage,
    addMessage,
    updateMessage,
    appendContent,
    addToolResult,
    clearMessages,
    setMessages,
    loadMessages,
    setStreaming,
    addActiveToolCall,
    updateActiveToolCall,
    removeActiveToolCall,
    setPendingConfirmation,
    addImage,
    removeImage,
    clearImages,
  };
});
