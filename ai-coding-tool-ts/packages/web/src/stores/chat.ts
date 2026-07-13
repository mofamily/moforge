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
  /** 消息唯一标识 */
  id: string;
  /** 消息来源角色 */
  role: "user" | "assistant" | "system" | "tool";
  /** 文本内容（流式输出时会被增量追加） */
  content: string;
  /** 附带图片（多模态输入用），每项为一个 dataUrl */
  images?: { dataUrl: string }[];
  /** 助手发起的工具调用列表 */
  toolCalls?: { id: string; function: { name: string; arguments: string } }[];
  /** 工具调用结果列表，便于在消息气泡内联展示执行结果 */
  toolResults?: {
    /** 关联的工具调用 id */
    toolCallId?: string;
    /** 工具名称 */
    name: string;
    /** 执行结果：是否成功及输出/错误 */
    result: { success: boolean; output?: string; error?: string };
    /** 所属任务步骤 id（可选） */
    stepId?: string;
    /** 所属任务步骤标题（可选） */
    stepTitle?: string;
    /** 所属任务步骤序号（可选） */
    stepIndex?: number;
  }[];
  /** 创建时间戳（毫秒） */
  timestamp: number;
  /** 是否处于流式输出中（用于显示打字动画） */
  streaming?: boolean;
}

export const useChatStore = defineStore("chat", () => {
  const messages = ref<ChatMessage[]>([]);
  const isStreaming = ref(false);
  const activeToolCalls = ref<ActiveToolCall[]>([]);
  const pendingConfirmation = ref<PendingConfirmation | null>(null);
  const selectedImages = ref<ChatInputImage[]>([]);

  const lastMessage = computed(() => messages.value[messages.value.length - 1]);

  /** 新增一条消息（自动补全 id 与 timestamp），返回新消息 id */
  function addMessage(msg: Omit<ChatMessage, "id" | "timestamp">) {
    const id = crypto.randomUUID();
    messages.value.push({ ...msg, id, timestamp: Date.now() });
    return id;
  }

  /** 按 id 局部更新某条消息字段 */
  function updateMessage(id: string, updates: Partial<ChatMessage>) {
    const idx = messages.value.findIndex((m) => m.id === id);
    if (idx !== -1) {
      messages.value[idx] = { ...messages.value[idx], ...updates };
    }
  }

  /** 向指定消息增量追加文本内容（流式输出核心写入点） */
  function appendContent(id: string, content: string) {
    const msg = messages.value.find((m) => m.id === id);
    if (msg) {
      msg.content += content;
    }
  }

  /** 为某条消息追加一个工具调用结果，并携带所属步骤信息 */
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

  /** 清空全部消息（切换会话时调用） */
  function clearMessages() {
    messages.value = [];
  }

  /** 用后端拉取的完整消息列表整体替换当前消息 */
  function setMessages(msgs: ChatMessage[]) {
    messages.value = msgs;
  }

  /** 从后端拉取某会话的历史消息，并重置流式/工具调用/确认等临时状态 */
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

  /** 设置是否处于流式输出中（控制输入框禁用与停止按钮显示） */
  function setStreaming(val: boolean) {
    isStreaming.value = val;
  }

  /** 记录一个正在进行的工具调用（用于状态栏展示） */
  function addActiveToolCall(tc: ActiveToolCall) {
    activeToolCalls.value.push(tc);
  }

  /** 按 id 局部更新某个进行中的工具调用状态 */
  function updateActiveToolCall(id: string, updates: Partial<ActiveToolCall>) {
    const idx = activeToolCalls.value.findIndex((t) => t.id === id);
    if (idx !== -1) {
      activeToolCalls.value[idx] = { ...activeToolCalls.value[idx], ...updates };
    }
  }

  /** 按 id 移除已完成的工具调用 */
  function removeActiveToolCall(id: string) {
    activeToolCalls.value = activeToolCalls.value.filter((t) => t.id !== id);
  }

  /** 设置或清除当前待用户确认的危险操作（null 表示无需确认） */
  function setPendingConfirmation(confirm: PendingConfirmation | null) {
    pendingConfirmation.value = confirm;
  }

  /** 向待发送输入框追加一张图片 */
  function addImage(img: ChatInputImage) {
    selectedImages.value.push(img);
  }

  /** 按 id 移除输入框中的某张图片 */
  function removeImage(id: string) {
    selectedImages.value = selectedImages.value.filter((img) => img.id !== id);
  }

  /** 清空输入框中的全部图片 */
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
