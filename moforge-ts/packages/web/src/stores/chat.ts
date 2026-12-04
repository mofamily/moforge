/**
 * Chat Store - 聊天消息状态管理（Web 版）
 *
 * 与 desktop 版的区别：
 * - 移除 @moforge/core 类型依赖
 * - 通过 API/WebSocket 与后端通信
 */
import { defineStore } from "pinia";
import { ref, computed } from "vue";
import type { ActiveToolCall, PendingConfirmation, ChatInputImage } from "../types";
import type { ChatMessage } from "../types/chat";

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

  /** 向指定助手消息追加一段推理流文本（§H2：真实 LLM 思考流可见化） */
  function appendThinking(id: string, text: string) {
    const msg = messages.value.find((m) => m.id === id);
    if (msg) {
      if (!msg.thinking) msg.thinking = [];
      msg.thinking.push(text);
    }
  }

  /** 向指定助手消息追加一个工具调用（§H2：对话气泡内联展示工具调用，替代 3s 消失的死路径） */
  function addMessageToolCall(msgId: string, tc: { id: string; name: string; args: string }) {
    const msg = messages.value.find((m) => m.id === msgId);
    if (msg) {
      if (!msg.toolCalls) msg.toolCalls = [];
      msg.toolCalls.push({ id: tc.id, function: { name: tc.name, arguments: tc.args } });
    }
  }

  /** 设置是否处于流式输出中（控制输入框禁用与停止按钮显示） */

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
      // 历史消息不可能处于「正在流式」态：若某条曾因运行中断（刷新/WS 断开/done 丢失）
      // 被持久化为 streaming:true，重载后必须强制复位，否则对话区会一直显示「Agent 正在思考…」尾巴。
      messages.value = msgs.map((m) => ({ ...m, streaming: false }));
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
    appendThinking,
    addMessageToolCall,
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
