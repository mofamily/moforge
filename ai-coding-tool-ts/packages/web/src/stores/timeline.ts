import { defineStore } from "pinia";
import { ref } from "vue";
import type { ChatMessage } from "./chat";
import type { TaskStateSnapshot } from "../api/chat";

/** 时间线中的一条聊天消息节点 */
export interface TimelineMessageItem {
  /** 节点类型标识 */
  kind: "message";
  /** 消息 id */
  id: string;
  /** 消息角色 */
  role: ChatMessage["role"];
  /** 文本内容 */
  content: string;
  /** 附图（可选） */
  images?: { dataUrl: string }[];
  /** 时间戳 */
  timestamp: number;
  /** 是否流式输出中 */
  streaming?: boolean;
}

/** 时间线中内嵌于步骤的单个工具调用记录 */
export interface TimelineToolCallItem {
  /** 工具调用 id */
  toolCallId: string;
  /** 所属步骤 id */
  stepId: string;
  /** 工具名称 */
  toolName: string;
  /** 调用状态 */
  status: "running" | "success" | "error";
  /** 输入参数文本（JSON 缩进，可选） */
  inputText?: string;
  /** 输出文本（可选） */
  outputText?: string;
  /** 错误文本（可选） */
  errorText?: string;
}

/** 时间线中的任务步骤节点，聚合步骤文本与工具调用 */
export interface TimelineStepItem {
  /** 节点类型标识 */
  kind: "step";
  /** 节点 id */
  id: string;
  /** 所属计划 id */
  planId: string;
  /** 步骤 id（对应后端） */
  stepId: string;
  /** 步骤序号 */
  stepIndex: number;
  /** 步骤标题 */
  title: string;
  /** 步骤状态 */
  status: "pending" | "running" | "completed" | "failed" | "skipped" | "paused";
  /** 流式累积的步骤文本 */
  streamedText: string;
  /** 最终摘要（可选） */
  finalSummary?: string;
  /** 该步骤下的工具调用列表 */
  toolCalls: TimelineToolCallItem[];
  /** 卡片是否展开 */
  expanded: boolean;
  /** 是否在时间线中可见（pending 步骤默认隐藏，避免剧透） */
  visible: boolean;
}

/** 时间线条目：消息节点或步骤节点的联合类型 */
export type TimelineItem = TimelineMessageItem | TimelineStepItem;

/** 步骤分隔标记（不可见字符包裹），用于从结构化消息中切分各步骤文本 */
const STEP_BOUNDARY = "\u2063STEP\u2063";
/** 摘要分隔标记，用于从结构化消息中切分尾部总结 */
const SUMMARY_BOUNDARY = "\u2063SUMMARY\u2063";

/**
 * 解析工具调用响应字符串，提取 output / error 文本。
 *
 * 优先按 JSON 读取 `output` 或 `error` 字段；兜底将原始字符串或
 * 格式化后的 JSON 作为 output 返回，保证任何形态都能展示。
 *
 * @param raw 后端下发的 response_json 字符串
 * @returns 包含可选输出或错误文本的对象
 */
function parseToolResponse(raw: string): { outputText?: string; errorText?: string } {
  try {
    const parsed = JSON.parse(raw);
    if (typeof parsed?.output === "string") return { outputText: parsed.output };
    if (typeof parsed?.error === "string") return { errorText: parsed.error };
    if (typeof parsed === "string") return { outputText: parsed };
    return { outputText: JSON.stringify(parsed, null, 2) };
  } catch {
    return { outputText: raw };
  }
}

/**
 * 解析结构化助理消息：按 STEP/SUMMARY 分隔标记拆出前置摘要、各步骤文本与尾部总结。
 *
 * @param content 原始消息内容（可能含特殊分隔标记）
 * @returns 前置摘要、按 stepId 归类的步骤文本、尾部总结
 */
function parseStructuredMessage(content: string): {
  leadSummary: string;
  stepTexts: Record<string, string>;
  tailSummary: string;
} {
  const raw = content || "";
  const summaryMarkerIndex = raw.indexOf(SUMMARY_BOUNDARY);
  const beforeSummary = summaryMarkerIndex >= 0 ? raw.slice(0, summaryMarkerIndex) : raw;
  const tailSummary = summaryMarkerIndex >= 0
    ? raw.slice(summaryMarkerIndex + SUMMARY_BOUNDARY.length).trim()
    : "";

  const boundaryRe = new RegExp("\\n?" + STEP_BOUNDARY + ":id:([^\\u2063]+):title:([^\\u2063]*)" + "\u2063", "g");
  const stepTexts: Record<string, string> = {};
  let leadSummary = beforeSummary;
  let lastBoundary: { stepId: string; pos: number } | null = null;
  let matchedFirst = false;
  let match: RegExpExecArray | null;

  while ((match = boundaryRe.exec(beforeSummary)) !== null) {
    if (!matchedFirst) {
      leadSummary = beforeSummary.slice(0, match.index).trim();
      matchedFirst = true;
    }
    if (lastBoundary) {
      stepTexts[lastBoundary.stepId] = beforeSummary.slice(lastBoundary.pos, match.index).trim();
    }
    lastBoundary = { stepId: match[1], pos: match.index + match[0].length };
  }

  if (lastBoundary) {
    stepTexts[lastBoundary.stepId] = beforeSummary.slice(lastBoundary.pos).trim();
  }

  return {
    leadSummary: matchedFirst ? leadSummary : beforeSummary.trim(),
    stepTexts,
    tailSummary,
  };
}

/** 基于基础消息 id 构造其对应的总结消息 id */
function buildSummaryMessageId(baseMessageId: string): string {
  return `${baseMessageId}::summary`;
}

/** 判断某步骤状态是否应被揭示（非 pending 时展示，避免提前剧透未完成步骤） */
function shouldRevealStep(status?: string): boolean {
  return !!status && status !== "pending";
}

/**
 * 时间线 Store — 把聊天消息与任务步骤统一编排成一条可渲染的时间流。
 *
 * 它解析后端下发的结构化助理消息（含 STEP/SUMMARY 标记），将步骤文本
 * 归属到对应步骤节点，并聚合工具调用，使 UI 能够边流式边展示。
 */
export const useTimelineStore = defineStore("timeline", () => {
  const sessionId = ref<string | null>(null);
  const items = ref<TimelineItem[]>([]);
  const assistantMessageId = ref<string | null>(null);
  const summaryMessageId = ref<string | null>(null);

  /** 清空整条时间线及当前会话引用 */
  function clear() {
    sessionId.value = null;
    items.value = [];
    assistantMessageId.value = null;
    summaryMessageId.value = null;
  }

  /** 设置当前时间线所属会话 id */
  function setSession(id: string) {
    sessionId.value = id;
  }

  /** 按 stepId 查找步骤节点 */
  function findStep(stepId: string): TimelineStepItem | undefined {
    return items.value.find((item): item is TimelineStepItem => item.kind === "step" && item.stepId === stepId);
  }

  /** 取某步骤下聚合的工具调用列表（供 TaskStepNode 内联渲染执行明细，§4.4 G2） */
  function getStepToolCalls(stepId: string): TimelineToolCallItem[] {
    return findStep(stepId)?.toolCalls ?? [];
  }

  /** 按 id 查找消息节点 */
  function findMessage(messageId: string): TimelineMessageItem | undefined {
    return items.value.find((item): item is TimelineMessageItem => item.kind === "message" && item.id === messageId);
  }

  /** 新增或更新一条消息节点；若是助理消息则同步刷新 summary 关联 id */
  function upsertMessage(message: ChatMessage) {
    const idx = items.value.findIndex((item) => item.kind === "message" && item.id === message.id);
    const nextItem: TimelineMessageItem = {
      kind: "message",
      id: message.id,
      role: message.role,
      content: message.content,
      images: message.images,
      timestamp: message.timestamp,
      streaming: message.streaming,
    };
    if (idx >= 0) {
      items.value[idx] = nextItem;
    } else {
      items.value.push(nextItem);
    }
    if (message.role === "assistant") {
      assistantMessageId.value = message.id;
      summaryMessageId.value = buildSummaryMessageId(message.id);
    }
  }

  /** 向指定消息增量追加文本 */
  function appendMessageContent(id: string, content: string) {
    const target = findMessage(id);
    if (target) target.content += content;
  }

  /** 更新消息的流式状态 */
  function setMessageStreaming(id: string, streaming: boolean) {
    const target = findMessage(id);
    if (target) target.streaming = streaming;
  }

  /** 确保计划步骤节点已存在（缺失则创建，pending 步骤默认隐藏） */
  function ensurePlanSteps(planId: string, steps: Array<{ id: string; index?: number; title: string; status?: string }>) {
    for (const step of steps) {
      const exists = findStep(step.id);
      if (exists) continue;
      items.value.push({
        kind: "step",
        id: step.id,
        planId,
        stepId: step.id,
        stepIndex: step.index ?? 0,
        title: step.title,
        status: (step.status as TimelineStepItem["status"]) || "pending",
        streamedText: "",
        toolCalls: [],
        expanded: false,
        visible: shouldRevealStep(step.status),
      });
    }
  }

  /** 揭示某步骤（设为可见），并可选择性展开卡片 */
  function revealStep(stepId: string, expanded?: boolean) {
    const target = findStep(stepId);
    if (!target) return;
    target.visible = true;
    if (expanded !== undefined) target.expanded = expanded;
  }

  /** 更新步骤节点字段；状态变为非 pending 时自动揭示 */
  function updateStep(stepId: string, updates: Partial<Omit<TimelineStepItem, "kind" | "id" | "planId" | "stepId" | "toolCalls">>) {
    const target = findStep(stepId);
    if (!target) return;
    Object.assign(target, updates);
    if (updates.status && shouldRevealStep(updates.status)) {
      target.visible = true;
    }
  }

  /** 向步骤节点增量追加流式文本并揭示该步骤 */
  function appendStepText(stepId: string, content: string) {
    const target = findStep(stepId);
    if (!target) return;
    target.visible = true;
    target.streamedText += content;
  }

  /** 获取当前正在运行步骤的 id（逆向查找最后一个 running 步骤） */
  function getRunningStepId(): string | null {
    const running = [...items.value].reverse().find((item): item is TimelineStepItem => item.kind === "step" && item.status === "running");
    return running?.stepId || null;
  }

  /** 在指定步骤下开始一个工具调用（已存在则更新为 running） */
  function startToolCall(stepId: string, toolCallId: string, toolName: string, params?: unknown) {
    const target = findStep(stepId);
    if (!target) return;
    target.visible = true;
    const existing = target.toolCalls.find((call) => call.toolCallId === toolCallId);
    const inputText = params == null ? undefined : JSON.stringify(params, null, 2);
    if (existing) {
      existing.status = "running";
      existing.toolName = toolName;
      existing.inputText = inputText;
      return;
    }
    target.toolCalls.push({
      toolCallId,
      stepId,
      toolName,
      status: "running",
      inputText,
    });
  }

  /** 标记某个工具调用完成，并写入输出/错误文本、揭示所属步骤 */
  function finishToolCall(toolCallId: string, payload: { success: boolean; output?: string; error?: string }) {
    for (const item of items.value) {
      if (item.kind !== "step") continue;
      const target = item.toolCalls.find((call) => call.toolCallId === toolCallId);
      if (!target) continue;
      target.status = payload.success ? "success" : "error";
      target.outputText = payload.output;
      target.errorText = payload.error;
      item.visible = true;
      return;
    }
  }

  /**
   * 按内容分流累加助理文本：含 SUMMARY 标记则写入总结消息；
   * 否则有运行中的步骤则累加到该步骤，都没有则累加到普通消息。
   */
  function appendAssistantText(messageId: string, content: string) {
    if (!content) return;
    if (content.includes(SUMMARY_BOUNDARY)) {
      const [, tail = ""] = content.split(SUMMARY_BOUNDARY);
      const summaryId = buildSummaryMessageId(messageId);
      const target = findMessage(summaryId);
      if (target) {
        target.content += tail;
      } else {
        items.value.push({
          kind: "message",
          id: summaryId,
          role: "assistant",
          content: tail,
          timestamp: Date.now(),
          streaming: true,
        });
      }
      summaryMessageId.value = summaryId;
      return;
    }

    const runningStepId = getRunningStepId();
    if (runningStepId) {
      appendStepText(runningStepId, content);
      return;
    }

    appendMessageContent(messageId, content);
  }

  /** 从历史事件与任务快照重建整条时间线（切换会话/刷新时调用） */
  function hydrateFromHistory(id: string, messages: ChatMessage[], snapshot: TaskStateSnapshot) {
    sessionId.value = id;
    const nextItems: TimelineItem[] = [];

    const toolCallsByStep = new Map<string, TimelineToolCallItem[]>();
    for (const call of snapshot.toolCalls) {
      const parsed = parseToolResponse(call.response_json);
      const existing = toolCallsByStep.get(call.step_id) || [];
      existing.push({
        toolCallId: call.id,
        stepId: call.step_id,
        toolName: call.tool_name,
        status: call.status === "error" ? "error" : "success",
        inputText: call.request_json,
        outputText: parsed.outputText,
        errorText: parsed.errorText,
      });
      toolCallsByStep.set(call.step_id, existing);
    }

    const renderedSteps = new Set<string>();

    for (const message of messages) {
      if (message.role === "tool") continue;

      const hasStructuredSteps = !!snapshot.plan && (
        (message.content || "").includes(STEP_BOUNDARY) ||
        (message.content || "").includes(SUMMARY_BOUNDARY) ||
        !!message.toolResults?.some((result) => !!result.stepId)
      );

      if (message.role === "assistant" && hasStructuredSteps && snapshot.plan) {
        const parsed = parseStructuredMessage(message.content || "");
        if (parsed.leadSummary) {
          nextItems.push({
            kind: "message",
            id: message.id,
            role: message.role,
            content: parsed.leadSummary,
            images: message.images,
            timestamp: message.timestamp,
            streaming: false,
          });
        }

        for (const step of snapshot.steps) {
          if (renderedSteps.has(step.id)) continue;
          renderedSteps.add(step.id);
          nextItems.push({
            kind: "step",
            id: step.id,
            planId: step.plan_id,
            stepId: step.id,
            stepIndex: step.step_index,
            title: step.title,
            status: step.status,
            streamedText: parsed.stepTexts[step.id] || step.result_summary || "",
            finalSummary: step.result_summary || undefined,
            toolCalls: toolCallsByStep.get(step.id) || [],
            expanded: step.status === "running",
            visible: true,
          });
        }

        if (parsed.tailSummary) {
          nextItems.push({
            kind: "message",
            id: buildSummaryMessageId(message.id),
            role: message.role,
            content: parsed.tailSummary,
            timestamp: message.timestamp + 1,
            streaming: false,
          });
        }
        continue;
      }

      nextItems.push({
        kind: "message",
        id: message.id,
        role: message.role,
        content: message.content,
        images: message.images,
        timestamp: message.timestamp,
        streaming: false,
      });
    }

    if (snapshot.plan) {
      for (const step of snapshot.steps) {
        if (renderedSteps.has(step.id)) continue;
        nextItems.push({
          kind: "step",
          id: step.id,
          planId: step.plan_id,
          stepId: step.id,
          stepIndex: step.step_index,
          title: step.title,
          status: step.status,
          streamedText: step.result_summary || "",
          finalSummary: step.result_summary || undefined,
          toolCalls: toolCallsByStep.get(step.id) || [],
          expanded: step.status === "running",
          visible: true,
        });
      }
    }

    items.value = nextItems;
    const lastAssistant = [...messages].reverse().find((message) => message.role === "assistant");
    assistantMessageId.value = lastAssistant?.id || null;
    summaryMessageId.value = lastAssistant ? buildSummaryMessageId(lastAssistant.id) : null;
  }

  return {
    sessionId,
    items,
    assistantMessageId,
    summaryMessageId,
    clear,
    setSession,
    upsertMessage,
    appendMessageContent,
    appendAssistantText,
    setMessageStreaming,
    ensurePlanSteps,
    revealStep,
    updateStep,
    appendStepText,
    getRunningStepId,
    getStepToolCalls,
    startToolCall,
    finishToolCall,
    hydrateFromHistory,
  };
});
