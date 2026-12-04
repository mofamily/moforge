/**
 * Chat。
 *
 * 导出符号：ChatMessage, useChatStore。
 */
import { defineStore } from "pinia";

import { ref, computed } from "vue";

import type { Message, ToolCall, ToolResult } from "@moforge/core";

import type { PendingConfirmation } from "../types";



/**

 * ChatMessage — 聊天消息视图模型。

 *

 * 在 core 的 Message 之上补充了 UI 所需字段：本地唯一 id、时间戳、

 * 流式标记 streaming 以及工具调用 / 结果的展示结构。

 */

export interface ChatMessage {

  id: string;

  role: "user" | "assistant" | "system" | "tool";

  content: string;

  toolCalls?: ToolCall[];

  toolResults?: { name: string; result: ToolResult }[];

  timestamp: number;

  streaming?: boolean;

}



/** 负责：维护聊天消息列表、流式状态、进行中的工具调用与待确认项。 */

export const useChatStore = defineStore("chat", () => {

  const messages = ref<ChatMessage[]>([]);

  const isStreaming = ref(false);

  const currentStreamContent = ref("");

  const activeToolCalls = ref<Map<string, { name: string; status: "running" | "success" | "error" }>>(new Map());

  const pendingConfirmation = ref<PendingConfirmation | null>(null);



  const lastMessage = computed(() => messages.value[messages.value.length - 1]);



  /** 追加一条消息并补全 id 与时间戳，返回新消息的 id。 */

  function addMessage(msg: Omit<ChatMessage, "id" | "timestamp">) {

    const id = crypto.randomUUID();

    messages.value.push({ ...msg, id, timestamp: Date.now() });

    return id;

  }



/**
 * 按 id 更新一条消息的部分字段（响应式）。
 * @param id 消息 ID
 * @param updates 部分更新
 */
  function updateMessage(id: string, updates: Partial<ChatMessage>) {

    const idx = messages.value.findIndex((m) => m.id === id);

    if (idx !== -1) {

      messages.value[idx] = { ...messages.value[idx], ...updates };

    }

  }



  /** 把流式文本增量追加到「最后一条 assistant 且处于 streaming」的消息上。 */

  function appendToLastAssistant(content: string) {

    const last = messages.value[messages.value.length - 1];

    if (last && last.role === "assistant" && last.streaming) {

      last.content += content;

    }

  }



  /** 登记一个开始执行的工具调用，返回其 id 以便后续更新状态。 */

  function addToolCall(toolName: string) {

    const id = crypto.randomUUID();

    activeToolCalls.value.set(id, { name: toolName, status: "running" });

    return id;

  }



/**
 * 更新某工具调用的状态（运行/成功/失败）。
 * @param id 工具调用 ID
 * @param status 新状态
 */
  function updateToolCall(id: string, status: "running" | "success" | "error") {

    const tc = activeToolCalls.value.get(id);

    if (tc) {

      tc.status = status;

    }

  }



/**
 * 清空所有消息。
 */
  function clearMessages() {

    messages.value = [];

    activeToolCalls.value.clear();

  }



/**
 * 设置是否正在流式输出。
 * @param val 流式标志
 */
  function setStreaming(val: boolean) {

    isStreaming.value = val;

  }



/**
 * 写入当前流式增量内容（拼接展示）。
 * @param content 增量内容
 */
  function setCurrentStreamContent(content: string) {

    currentStreamContent.value = content;

  }



  /** 设置 / 清除当前待确认的工具调用（null 表示无待确认项）。 */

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

